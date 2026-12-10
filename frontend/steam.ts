import { extractAppBlock, KV, parseKV } from './kv';

const w = window as any;
const steam = () => w.SteamClient;

export interface ManifestRef {
	branch: string;
	gid: string;
	size?: string;
	encrypted?: boolean;
}

export interface Depot {
	id: string;
	name?: string;
	oslist?: string;
	osarch?: string;
	language?: string;
	dlcappid?: string;
	manifests: ManifestRef[];
}

export interface Branch {
	name: string;
	buildid?: string;
	timeupdated?: number;
	description?: string;
	pwdrequired?: boolean;
}

export interface AppInfo {
	appid: number;
	name?: string;
	depots: Depot[];
	branches: Branch[];
}

export function hasConsole(): boolean {
	return typeof steam()?.Console?.ExecCommand === 'function';
}

export function canReadConsole(): boolean {
	return typeof steam()?.Console?.RegisterForSpewOutput === 'function';
}

export function execCommand(cmd: string) {
	steam().Console.ExecCommand(cmd);
}

/** Listens to Steam console output. Returns a function that stops listening. */
export function onConsoleOutput(cb: (text: string) => void): () => void {
	if (!canReadConsole()) return () => {};
	const reg = steam().Console.RegisterForSpewOutput((out: { spew: string }) => {
		try {
			cb(out?.spew ?? '');
		} catch (e) {
			console.error('[Old Versions] spew handler failed', e);
		}
	});
	return () => reg?.unregister?.();
}

/**
 * Runs a console command and collects what Steam prints until `done(text)` returns true
 * or the timeout runs out. Resolves with everything collected.
 */
export function captureCommand(cmd: string, done: (text: string) => boolean, timeoutMs: number): Promise<string> {
	return new Promise((resolve) => {
		let text = '';
		let finished = false;
		const finish = () => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			stop();
			resolve(text);
		};
		const stop = onConsoleOutput((chunk) => {
			text += chunk + '\n';
			if (done(text)) finish();
		});
		const timer = setTimeout(finish, timeoutMs);
		execCommand(cmd);
	});
}

function str(v: KV | string | undefined): string | undefined {
	return typeof v === 'string' ? v : undefined;
}

function obj(v: KV | string | undefined): KV | undefined {
	return v && typeof v === 'object' ? v : undefined;
}

function parseAppInfo(appid: number, root: KV): AppInfo {
	const app = obj(root[String(appid)]) ?? root;
	const common = obj(app.common);
	const depotsKV = obj(app.depots) ?? {};
	const depots: Depot[] = [];
	const branches: Branch[] = [];

	const branchesKV = obj(depotsKV.branches) ?? {};
	for (const [name, b] of Object.entries(branchesKV)) {
		const bo = obj(b);
		if (!bo) continue;
		branches.push({
			name,
			buildid: str(bo.buildid),
			timeupdated: Number(str(bo.timeupdated)) || undefined,
			description: str(bo.description),
			pwdrequired: str(bo.pwdrequired) === '1',
		});
	}

	for (const [id, d] of Object.entries(depotsKV)) {
		if (!/^\d+$/.test(id)) continue;
		const dobj = obj(d);
		if (!dobj) continue;
		// Shared depots (redistributables) belong to another app, so download_depot can't get them through this one.
		if (str(dobj.depotfromapp)) continue;

		const config = obj(dobj.config);
		const manifests: ManifestRef[] = [];
		const addManifests = (block: KV | undefined, encrypted: boolean) => {
			if (!block) return;
			for (const [branch, m] of Object.entries(block)) {
				// Newer app info: "public" { "gid" "..." "size" "..." }, older: "public" "gid"
				const gid = typeof m === 'string' ? m : str(m.gid);
				if (gid && /^\d+$/.test(gid)) {
					manifests.push({ branch, gid, size: typeof m === 'string' ? undefined : str(m.size), encrypted });
				}
			}
		};
		addManifests(obj(dobj.manifests), false);
		addManifests(obj(dobj.encryptedmanifests), true);

		depots.push({
			id,
			name: str(dobj.name),
			oslist: str(config?.oslist),
			osarch: str(config?.osarch),
			language: str(config?.language),
			dlcappid: str(dobj.dlcappid),
			manifests,
		});
	}

	depots.sort((a, b) => Number(a.id) - Number(b.id));
	return { appid, name: str(common?.name), depots, branches };
}

/** Reads the app's depots and current manifests from Steam's own app info cache, through the console. */
export async function readAppInfo(appid: number): Promise<AppInfo> {
	if (!hasConsole() || !canReadConsole()) throw new Error('This Steam version has no console API for plugins.');

	const run = () =>
		captureCommand(`app_info_print ${appid}`, (t) => extractAppBlock(t, appid) !== null || /No app info for AppID/i.test(t), 4000);

	let text = await run();
	let block = extractAppBlock(text, appid);
	if (!block) {
		// Not in the local cache yet. Ask Steam for it and try once more.
		execCommand(`app_info_request ${appid}`);
		await new Promise((r) => setTimeout(r, 2500));
		text = await run();
		block = extractAppBlock(text, appid);
	}
	if (!block) throw new Error('Steam did not print app info for this game.');
	return parseAppInfo(appid, parseKV(block));
}

/** The appid of the library page that's open in the main window, if any. */
export function currentLibraryAppId(): number | null {
	const paths = [w.MainWindowBrowserManager?.m_lastLocation?.pathname, w.SteamUIStore?.WindowStore?.MainWindowInstance?.m_history?.location?.pathname];
	for (const p of paths) {
		const m = typeof p === 'string' && p.match(/\/library\/app\/(\d+)/);
		if (m) return Number(m[1]);
	}
	return null;
}

export function appName(appid: number): string | undefined {
	try {
		return w.appStore?.GetAppOverviewByAppID?.(appid)?.display_name;
	} catch {
		return undefined;
	}
}

export function openInBrowser(url: string) {
	const sys = steam()?.System;
	if (typeof sys?.OpenInSystemBrowser === 'function') sys.OpenInSystemBrowser(url);
	else steam()?.URL?.ExecuteSteamURL?.(`steam://openurl_external/${url}`);
}

export function openFolder(path: string) {
	steam()?.System?.OpenLocalDirectoryInSystemExplorer?.(path);
}

export function openSteamConsole() {
	steam()?.URL?.ExecuteSteamURL?.('steam://open/console');
}

export async function copyText(text: string, doc: Document = document): Promise<boolean> {
	try {
		await (doc.defaultView ?? window).navigator.clipboard.writeText(text);
		return true;
	} catch {
		/* fall through to the old way */
	}
	try {
		const ta = doc.createElement('textarea');
		ta.value = text;
		ta.style.position = 'fixed';
		ta.style.opacity = '0';
		doc.body.appendChild(ta);
		ta.select();
		const ok = doc.execCommand('copy');
		ta.remove();
		return ok;
	} catch {
		return false;
	}
}

export type DepotKind = 'game' | 'language' | 'dlc';

export function depotKind(d: Depot): DepotKind {
	if (d.dlcappid) return 'dlc';
	if (d.language) return 'language';
	return 'game';
}

export function currentOS(): 'windows' | 'macos' | 'linux' {
	const p = (navigator.platform || navigator.userAgent).toLowerCase();
	if (p.includes('mac')) return 'macos';
	if (p.includes('linux')) return 'linux';
	return 'windows';
}

/** True if the depot is for this computer's OS, or for every OS. */
export function forThisOS(d: Depot): boolean {
	if (!d.oslist) return true;
	return d.oslist.split(',').map((s) => s.trim()).includes(currentOS());
}

/** With a delta manifest Steam only downloads the files that differ from it. */
export function downloadCommand(appid: number, depot: string, manifest: string, delta?: string) {
	return `download_depot ${appid} ${depot} ${manifest}` + (delta && delta !== manifest ? ' ' + delta : '');
}

/** Sets Steam's update setting for the game. 1 is "only update this game when I launch it". */
export function setUpdateOnLaunch(appid: number): boolean {
	try {
		steam().Apps.SetAppAutoUpdateBehavior(appid, 1);
		return true;
	} catch {
		return false;
	}
}
