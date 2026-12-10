// Local list of manifest IDs per depot. It grows every time the plugin sees a new one
// in Steam's app info or in the installed game, and when you add one by hand.

import { pluginConfig } from 'millennium';
import { AppInfo } from './steam';

export type Source = 'appinfo' | 'installed' | 'manual';

export interface HistoryEntry {
	gid: string;
	source: Source;
	branch?: string;
	buildid?: string;
	/** Unix seconds when the plugin first saw this manifest. */
	firstSeen: number;
	/** Unix seconds when the branch last changed, from app info. */
	timeupdated?: number;
	note?: string;
}

export type AppHistory = { [depot: string]: HistoryEntry[] };

const key = (appid: number) => `history_${appid}`;
const now = () => Math.floor(Date.now() / 1000);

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

function add(h: AppHistory, depot: string, e: Omit<HistoryEntry, 'firstSeen'>): boolean {
	const list = (h[depot] ??= []);
	const existing = list.find((x) => x.gid === e.gid);
	if (existing) {
		// keep the first time we saw it, fill in details we didn't have
		let changed = false;
		if (!existing.branch && e.branch) (existing.branch = e.branch), (changed = true);
		if (!existing.buildid && e.buildid) (existing.buildid = e.buildid), (changed = true);
		if (!existing.timeupdated && e.timeupdated) (existing.timeupdated = e.timeupdated), (changed = true);
		if (e.note && existing.note !== e.note) (existing.note = e.note), (changed = true);
		return changed;
	}
	list.push({ ...e, firstSeen: now() });
	return true;
}

/** Merges what Steam reports right now into the saved history and returns the result. */
export async function recordSeen(info: AppInfo, installed: { [depot: string]: string }): Promise<AppHistory> {
	const h = await load(info.appid);
	let changed = false;
	const branchById = new Map(info.branches.map((b) => [b.name, b]));

	for (const d of info.depots) {
		for (const m of d.manifests) {
			const b = branchById.get(m.branch);
			changed = add(h, d.id, { gid: m.gid, source: 'appinfo', branch: m.branch, buildid: b?.buildid, timeupdated: b?.timeupdated }) || changed;
		}
	}
	for (const [depot, gid] of Object.entries(installed ?? {})) {
		if (/^\d+$/.test(gid) && gid !== '0') changed = add(h, depot, { gid, source: 'installed' }) || changed;
	}

	if (changed) await save(info.appid, h);
	return h;
}

export async function addManual(appid: number, depot: string, gid: string, note?: string): Promise<AppHistory> {
	const h = await load(appid);
	add(h, depot, { gid, source: 'manual', note });
	await save(appid, h);
	return h;
}

export async function removeEntry(appid: number, depot: string, gid: string): Promise<AppHistory> {
	const h = await load(appid);
	h[depot] = (h[depot] ?? []).filter((e) => e.gid !== gid);
	await save(appid, h);
	return h;
}

export { load as loadHistory };
