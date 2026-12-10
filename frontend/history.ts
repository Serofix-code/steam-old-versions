// Local list of manifest IDs per depot. It grows every time the plugin finds a new one:
// in Steam's app info, in the installed game, in Steam's own logs and depotcache on this PC,
// in a list you paste from SteamDB, or when you add one by hand.

import { pluginConfig } from 'millennium';
import { AppInfo } from './steam';

export type Source = 'appinfo' | 'installed' | 'manual' | 'pc' | 'depotcache' | 'steamdb';

export interface HistoryEntry {
	gid: string;
	/** Where the plugin first found it. */
	source: Source;
	/** Every place it was found. Older saves don't have this. */
	sources?: Source[];
	branch?: string;
	buildid?: string;
	/** Unix seconds when the plugin first saw this manifest. */
	firstSeen: number;
	/** Unix seconds when the branch last changed, from app info. */
	timeupdated?: number;
	/** Unix seconds when this manifest was live, from Steam's logs or SteamDB. */
	date?: number;
	note?: string;
}

export type AppHistory = { [depot: string]: HistoryEntry[] };

export interface FoundManifest {
	gid: string;
	source: Source;
	date?: number;
	branch?: string;
	buildid?: string;
	timeupdated?: number;
	note?: string;
}

const key = (appid: number) => `history_${appid}`;
const now = () => Math.floor(Date.now() / 1000);

/** The best date we have for when a manifest was the current one. */
export const entryDate = (e: HistoryEntry) => e.timeupdated ?? e.date ?? e.firstSeen;

export const entrySources = (e: HistoryEntry): Source[] => e.sources ?? [e.source];

async function load(appid: number): Promise<AppHistory> {
	try {
		const v = await pluginConfig.get<AppHistory>(key(appid));
		if (v && typeof v === 'object') return v;
	} catch {
		/* config not available, use localStorage */
	}
	try {
		return JSON.parse(localStorage.getItem('old-versions:' + key(appid)) ?? '{}');
	} catch {
		return {};
	}
}

async function save(appid: number, h: AppHistory) {
	try {
		await pluginConfig.set(key(appid), h as any);
		return;
	} catch {
		/* fall back below */
	}
	localStorage.setItem('old-versions:' + key(appid), JSON.stringify(h));
}

function add(h: AppHistory, depot: string, e: FoundManifest): boolean {
	const list = (h[depot] ??= []);
	const existing = list.find((x) => x.gid === e.gid);
	if (!existing) {
		list.push({ ...e, sources: [e.source], firstSeen: now() });
		return true;
	}
	// keep what we had, fill in details we didn't have yet
	let changed = false;
	const sources = entrySources(existing);
	if (!sources.includes(e.source)) {
		existing.sources = [...sources, e.source];
		changed = true;
	}
	if (!existing.branch && e.branch) (existing.branch = e.branch), (changed = true);
	if (!existing.buildid && e.buildid) (existing.buildid = e.buildid), (changed = true);
	if (!existing.timeupdated && e.timeupdated) (existing.timeupdated = e.timeupdated), (changed = true);
	// the earliest date wins, that's closest to when the manifest came out
	if (e.date && (!existing.date || e.date < existing.date)) (existing.date = e.date), (changed = true);
	if (e.note && existing.note !== e.note) (existing.note = e.note), (changed = true);
	return changed;
}

/** Merges everything found right now into the saved history and returns the result. */
export async function recordFound(appid: number, found: { [depot: string]: FoundManifest[] }): Promise<AppHistory> {
	const h = await load(appid);
	let changed = false;
	for (const [depot, list] of Object.entries(found)) {
		for (const e of list) {
			if (/^\d+$/.test(e.gid) && e.gid !== '0') changed = add(h, depot, e) || changed;
		}
	}
	if (changed) await save(appid, h);
	return h;
}

/** Collects the manifests in app info and the installed game in the shape recordFound wants. */
export function foundInAppInfo(info: AppInfo, installed: { [depot: string]: string }) {
	const found: { [depot: string]: FoundManifest[] } = {};
	const branchById = new Map(info.branches.map((b) => [b.name, b]));
	for (const d of info.depots) {
		for (const m of d.manifests) {
			const b = branchById.get(m.branch);
			(found[d.id] ??= []).push({ gid: m.gid, source: 'appinfo', branch: m.branch, buildid: b?.buildid, timeupdated: b?.timeupdated });
		}
	}
	for (const [depot, gid] of Object.entries(installed ?? {})) (found[depot] ??= []).push({ gid, source: 'installed' });
	return found;
}

export async function addManual(appid: number, depot: string, gid: string, note?: string): Promise<AppHistory> {
	return recordFound(appid, { [depot]: [{ gid, source: 'manual', note }] });
}

export async function removeEntry(appid: number, depot: string, gid: string): Promise<AppHistory> {
	const h = await load(appid);
	h[depot] = (h[depot] ?? []).filter((e) => e.gid !== gid);
	await save(appid, h);
	return h;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function parseDate(line: string): number | undefined {
	const time = line.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
	const [hh, mm, ss] = time ? [Number(time[1]), Number(time[2]), Number(time[3] ?? 0)] : [0, 0, 0];
	const utc = /UTC|GMT|Z\b/.test(line);
	let y: number | undefined, mo: number | undefined, d: number | undefined;

	let m = line.match(/(\d{4})-(\d{2})-(\d{2})/);
	if (m) [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
	if (y === undefined) {
		m = line.match(/(\d{1,2})(?:st|nd|rd|th)? ([A-Za-z]{3,9}),? (\d{4})/);
		if (m && MONTHS.includes(m[2].slice(0, 3).toLowerCase())) [y, mo, d] = [Number(m[3]), MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), Number(m[1])];
	}
	if (y === undefined) {
		m = line.match(/([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})/);
		if (m && MONTHS.includes(m[1].slice(0, 3).toLowerCase())) [y, mo, d] = [Number(m[3]), MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), Number(m[2])];
	}
	if (y === undefined || mo === undefined || d === undefined) return undefined;
	const ms = utc ? Date.UTC(y, mo, d, hh, mm, ss) : new Date(y, mo, d, hh, mm, ss).getTime();
	return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

/**
 * Reads manifest IDs and their dates out of text you copied yourself, for example the
 * manifests table on a depot's SteamDB page. A date on its own line counts for the next ID.
 */
export function parseManifestList(text: string): { gid: string; date?: number }[] {
	const out: { gid: string; date?: number }[] = [];
	const seen = new Set<string>();
	let pending: number | undefined;
	for (const line of text.split(/\r?\n/)) {
		const date = parseDate(line);
		if (date) pending = date;
		const ids = line.match(/\b\d{12,20}\b/g) ?? [];
		for (const gid of ids) {
			if (seen.has(gid)) continue;
			seen.add(gid);
			out.push({ gid, date: pending });
		}
		if (ids.length) pending = undefined;
	}
	return out;
}

export async function importList(appid: number, depot: string, text: string): Promise<{ history: AppHistory; count: number }> {
	const list = parseManifestList(text);
	const history = await recordFound(appid, { [depot]: list.map((x) => ({ gid: x.gid, date: x.date, source: 'steamdb' as Source })) });
	return { history, count: list.length };
}

export { load as loadHistory };
