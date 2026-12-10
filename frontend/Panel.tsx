import { useCallback, useEffect, useMemo, useState } from 'react';
import {
	AppHistory,
	FoundManifest,
	HistoryEntry,
	addManual,
	entryDate,
	entrySources,
	foundInAppInfo,
	importList,
	loadHistory,
	recordFound,
	removeEntry,
} from './history';
import { cancelQueued, getJobs, Job, queueDownloads, startDownload, subscribe } from './downloads';
import {
	AppInfo,
	Branch,
	Depot,
	appName,
	canReadConsole,
	copyText,
	depotKind,
	downloadCommand,
	forThisOS,
	hasConsole,
	openFolder,
	openInBrowser,
	openSteamConsole,
	readAppInfo,
} from './steam';

declare const backend: {
	GetLocalInfo(appid: number): Promise<any>;
	GetContentFolder(appid: number): Promise<any>;
	GetSeenManifests(depots: string): Promise<any>;
};

interface LocalInfo {
	installed: { [depot: string]: string };
	installdir?: string;
	downloads: { depot: string; path: string }[];
}

const parseJSON = (r: any) => (typeof r === 'string' ? JSON.parse(r) : r);

async function getLocalInfo(appid: number): Promise<LocalInfo> {
	try {
		const r = parseJSON(await backend.GetLocalInfo(appid));
		return {
			installed: r?.installed && !Array.isArray(r.installed) ? r.installed : {},
			installdir: r?.installdir ?? undefined,
			downloads: Array.isArray(r?.downloads) ? r.downloads : [],
		};
	} catch (e) {
		console.warn('[Old Versions] GetLocalInfo failed', e);
		return { installed: {}, downloads: [] };
	}
}

/** Manifests Steam's logs and depotcache on this PC know about. */
async function getSeen(depots: string[]): Promise<{ [depot: string]: FoundManifest[] }> {
	const out: { [depot: string]: FoundManifest[] } = {};
	try {
		const list = parseJSON(await backend.GetSeenManifests(depots.join(',')));
		for (const x of Array.isArray(list) ? list : []) {
			const t = typeof x.time === 'string' ? new Date(x.time.replace(' ', 'T')).getTime() : NaN;
			(out[x.depot] ??= []).push({
				gid: String(x.gid),
				source: x.source === 'depotcache' ? 'depotcache' : 'pc',
				date: Number.isFinite(t) ? Math.floor(t / 1000) : undefined,
			});
		}
	} catch (e) {
		console.warn('[Old Versions] GetSeenManifests failed', e);
	}
	return out;
}

const fmtDate = (sec?: number) => (sec ? new Date(sec * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function fmtSize(bytes?: number | string) {
	const n = Number(bytes);
	if (!n) return '';
	if (n >= 1e9) return (n / 1e9).toFixed(1) + ' GB';
	if (n >= 1e6) return (n / 1e6).toFixed(0) + ' MB';
	return (n / 1e3).toFixed(0) + ' KB';
}

function depotLabel(d: Depot) {
	const parts: string[] = [];
	if (d.dlcappid) parts.push(appName(Number(d.dlcappid)) ?? 'DLC ' + d.dlcappid);
	if (d.name && !d.dlcappid) parts.push(d.name);
	if (d.language) parts.push(d.language);
	if (d.oslist) parts.push(d.oslist);
	if (d.osarch) parts.push(d.osarch + '-bit');
	return parts.join(' · ');
}

function useJobs(): Job[] {
	const [, setTick] = useState(0);
	useEffect(() => subscribe(() => setTick((t) => t + 1)), []);
	return getJobs();
}

const SOURCE_TAG: { [k: string]: string } = {
	pc: 'seen on this PC',
	depotcache: 'in depotcache',
	steamdb: 'SteamDB list',
};

function CopyButton({ text, doc, title }: { text: string; doc: Document; title: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<button
			className="ov-btn"
			title={title}
			onClick={async () => {
				setCopied(await copyText(text, doc));
				setTimeout(() => setCopied(false), 1500);
			}}
		>
			{copied ? 'Copied' : 'Copy'}
		</button>
	);
}

interface RowProps {
	appid: number;
	depot: Depot;
	entry: HistoryEntry;
	installedGid?: string;
	publicGid?: string;
	busy: boolean;
	doc: Document;
	onRemove: () => void;
}

function ManifestRow({ appid, depot, entry, installedGid, publicGid, busy, doc, onRemove }: RowProps) {
	const tags: { text: string; cls?: string }[] = [];
	const sources = entrySources(entry);
	if (entry.gid === installedGid) tags.push({ text: 'installed', cls: 'ov-installed' });
	if (entry.branch) tags.push({ text: entry.gid === publicGid ? 'public now' : entry.branch });
	if (entry.buildid) tags.push({ text: 'build ' + entry.buildid });
	for (const s of sources) if (SOURCE_TAG[s]) tags.push({ text: SOURCE_TAG[s] });
	if (sources.includes('manual')) tags.push({ text: entry.note || 'added by you', cls: 'ov-manual' });

	return (
		<div className="ov-row">
			<span className="ov-date">{fmtDate(entryDate(entry))}</span>
			<span className="ov-gid">{entry.gid}</span>
			<span className="ov-tags">
				{tags.map((t, i) => (
					<span key={i} className={'ov-tag ' + (t.cls ?? '')}>
						{t.text}
					</span>
				))}
			</span>
			<CopyButton text={downloadCommand(appid, depot.id, entry.gid)} doc={doc} title="Copy the download_depot command" />
			{sources.length === 1 && sources[0] === 'manual' && (
				<button className="ov-btn" title="Remove from the list" onClick={onRemove}>
					✕
				</button>
			)}
			<button className="ov-btn ov-primary" disabled={busy} onClick={() => startDownload(appid, depot.id, entry.gid)}>
				{busy ? 'Queued' : 'Download'}
			</button>
		</div>
	);
}

interface DepotProps {
	appid: number;
	depot: Depot;
	entries: HistoryEntry[];
	installedGid?: string;
	open: boolean;
	onToggle: () => void;
	jobs: Job[];
	doc: Document;
	onHistory: (h: AppHistory) => void;
}

const SHOW_FIRST = 12;

function DepotBlock({ appid, depot, entries, installedGid, open, onToggle, jobs, doc, onHistory }: DepotProps) {
	const [input, setInput] = useState('');
	const [importing, setImporting] = useState(false);
	const [pasted, setPasted] = useState('');
	const [importMsg, setImportMsg] = useState('');
	const [showAll, setShowAll] = useState(false);
	const publicGid = depot.manifests.find((m) => m.branch === 'public')?.gid;
	const gid = input.trim();
	const valid = /^\d{5,20}$/.test(gid);
	const size = fmtSize(depot.manifests.find((m) => m.branch === 'public')?.size);

	const sorted = useMemo(() => [...entries].sort((a, b) => entryDate(b) - entryDate(a)), [entries]);
	const shown = showAll ? sorted : sorted.slice(0, SHOW_FIRST);
	const oldest = sorted.length ? fmtDate(entryDate(sorted[sorted.length - 1])) : '';

	return (
		<div className="ov-depot">
			<div className="ov-depot-head" onClick={onToggle}>
				<span className="ov-caret">{open ? '▾' : '▸'}</span>
				<span className="ov-depot-id">{depot.id}</span>
				<span className="ov-depot-meta">{[depotLabel(depot), size].filter(Boolean).join(' · ')}</span>
				{installedGid && <span className="ov-tag ov-installed">installed</span>}
				<span className="ov-count">
					{entries.length} known{oldest ? `, back to ${oldest}` : ''}
				</span>
			</div>
			{open && (
				<div className="ov-list">
					{sorted.length === 0 && <div className="ov-empty">No manifests known yet. Import a list or paste one below.</div>}
					{shown.map((e) => (
						<ManifestRow
							key={e.gid}
							appid={appid}
							depot={depot}
							entry={e}
							installedGid={installedGid}
							publicGid={publicGid}
							doc={doc}
							busy={jobs.some((j) => j.depot === depot.id && j.manifest === e.gid && (j.state === 'running' || j.state === 'queued'))}
							onRemove={async () => onHistory(await removeEntry(appid, depot.id, e.gid))}
						/>
					))}
					{sorted.length > SHOW_FIRST && (
						<button className="ov-btn ov-link" onClick={() => setShowAll(!showAll)}>
							{showAll ? 'Show fewer' : `Show all ${sorted.length}`}
						</button>
					)}
					<div className="ov-add">
						<input
							className="ov-input"
							placeholder="Paste a manifest ID"
							value={input}
							onChange={(e) => setInput(e.currentTarget.value.replace(/[^\d]/g, ''))}
							onKeyDown={(e) => e.stopPropagation()}
						/>
						<button
							className="ov-btn"
							disabled={!valid}
							title="Keep this manifest in the list"
							onClick={async () => {
								onHistory(await addManual(appid, depot.id, gid));
								setInput('');
							}}
						>
							Save
						</button>
						<button
							className="ov-btn ov-primary"
							disabled={!valid}
							onClick={async () => {
								onHistory(await addManual(appid, depot.id, gid));
								startDownload(appid, depot.id, gid);
								setInput('');
							}}
						>
							Download
						</button>
					</div>
					<div className="ov-links">
						<button className="ov-btn ov-link" onClick={() => setImporting(!importing)}>
							{importing ? 'Close import' : 'Import the full list from SteamDB'}
						</button>
					</div>
					{importing && (
						<div className="ov-import">
							<div>
								1.{' '}
								<button className="ov-btn ov-link ov-inline" onClick={() => openInBrowser(`https://steamdb.info/depot/${depot.id}/manifests/`)}>
									Open this depot's manifests on SteamDB ↗
								</button>
								<br />
								2. Select the whole table there (from the first date to the last ID) and copy it.
								<br />
								3. Paste it here. Dates and manifest IDs get picked out and saved.
							</div>
							<textarea
								className="ov-input ov-textarea"
								placeholder="Paste the copied table here"
								value={pasted}
								onChange={(e) => setPasted(e.currentTarget.value)}
								onKeyDown={(e) => e.stopPropagation()}
							/>
							<div className="ov-add">
								<span className="ov-sub" style={{ flex: 1 }}>
									{importMsg}
								</span>
								<button
									className="ov-btn ov-primary"
									disabled={!pasted.trim()}
									onClick={async () => {
										const { history, count } = await importList(appid, depot.id, pasted);
										onHistory(history);
										setImportMsg(count ? `Found ${count} manifests.` : 'No manifest IDs found in that text.');
										if (count) {
											setPasted('');
											setShowAll(true);
										}
									}}
								>
									Import
								</button>
							</div>
						</div>
					)}
				</div>
			)}
		</div>
	);
}

interface VersionPlan {
	branch: Branch;
	files: { depot: Depot; gid: string; size?: string }[];
}

/**
 * A whole version is one branch: the game files for this OS plus the languages and DLC
 * you have installed, all at the manifests that branch points to.
 */
function planVersions(info: AppInfo, installed: { [depot: string]: string }): VersionPlan[] {
	const wanted = info.depots.filter((d) => forThisOS(d) && (depotKind(d) === 'game' || installed[d.id]));
	return info.branches
		.map((branch) => ({
			branch,
			files: wanted.flatMap((depot) => {
				const m = depot.manifests.find((x) => x.branch === branch.name);
				return m ? [{ depot, gid: m.gid, size: m.size }] : [];
			}),
		}))
		.filter((p) => p.files.some((f) => depotKind(f.depot) === 'game'))
		.sort((a, b) => (b.branch.timeupdated ?? 0) - (a.branch.timeupdated ?? 0));
}

function VersionRow({ appid, plan, installed, jobs, doc }: { appid: number; plan: VersionPlan; installed: { [d: string]: string }; jobs: Job[]; doc: Document }) {
	const { branch, files } = plan;
	const total = files.reduce((s, f) => s + (Number(f.size) || 0), 0);
	const isInstalled = files.every((f) => installed[f.depot.id] === f.gid);
	const busy = files.some((f) => jobs.some((j) => j.depot === f.depot.id && j.manifest === f.gid && (j.state === 'running' || j.state === 'queued')));
	const commands = files.map((f) => downloadCommand(appid, f.depot.id, f.gid)).join('\n');

	return (
		<div className="ov-row ov-version">
			<span className="ov-date">{fmtDate(branch.timeupdated)}</span>
			<span className="ov-version-name">
				{branch.name}
				{branch.description && <span className="ov-sub"> {branch.description}</span>}
			</span>
			<span className="ov-tags">
				{isInstalled && <span className="ov-tag ov-installed">installed</span>}
				{branch.buildid && <span className="ov-tag">build {branch.buildid}</span>}
				<span className="ov-tag" title={files.map((f) => f.depot.id).join(', ')}>
					{files.length} depot{files.length === 1 ? '' : 's'}
					{total ? ', ' + fmtSize(total) : ''}
				</span>
				{branch.pwdrequired && <span className="ov-tag ov-warn">needs password</span>}
			</span>
			<CopyButton text={commands} doc={doc} title="Copy all download_depot commands, one per line" />
			<button
				className="ov-btn ov-primary"
				disabled={busy || branch.pwdrequired}
				onClick={() => queueDownloads(appid, files.map((f) => ({ depot: f.depot.id, manifest: f.gid })))}
			>
				{busy ? 'Queued' : 'Download'}
			</button>
		</div>
	);
}

type Tab = 'versions' | 'languages' | 'dlc';

export interface PanelProps {
	appid: number;
	doc: Document;
	onClose: () => void;
}

export function Panel({ appid, doc, onClose }: PanelProps) {
	const [info, setInfo] = useState<AppInfo | null>(null);
	const [local, setLocal] = useState<LocalInfo>({ installed: {}, downloads: [] });
	const [history, setHistory] = useState<AppHistory>({});
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [open, setOpen] = useState<{ [depot: string]: boolean }>({});
	const [tab, setTab] = useState<Tab>('versions');
	const [allOS, setAllOS] = useState(false);
	const [contentFolder, setContentFolder] = useState<string>('');
	const jobs = useJobs().filter((j) => j.appid === appid);
	const consoleOk = hasConsole() && canReadConsole();

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		const [loc, folder] = await Promise.all([getLocalInfo(appid), backend.GetContentFolder(appid).catch(() => '')]);
		setLocal(loc);
		setContentFolder(typeof folder === 'string' ? folder : '');
		setHistory(await loadHistory(appid));
		try {
			const ai = await readAppInfo(appid);
			setInfo(ai);
			const found = foundInAppInfo(ai, loc.installed);
			const seen = await getSeen(ai.depots.map((d) => d.id));
			for (const [depot, list] of Object.entries(seen)) (found[depot] ??= []).push(...list);
			setHistory(await recordFound(appid, found));
			setOpen((o) => {
				if (Object.keys(o).length) return o;
				const first = ai.depots.find((d) => depotKind(d) === 'game' && loc.installed[d.id]);
				return first ? { [first.id]: true } : {};
			});
		} catch (e: any) {
			setError(String(e?.message ?? e));
		}
		setLoading(false);
	}, [appid]);

	useEffect(() => {
		load();
	}, [load]);

	const name = info?.name ?? appName(appid) ?? `App ${appid}`;
	const depots = info?.depots ?? [];
	const visible = depots.filter((d) => allOS || forThisOS(d));
	const hiddenCount = depots.length - visible.length;
	const byKind = (k: string) =>
		visible
			.filter((d) => depotKind(d) === k)
			.sort((a, b) => Number(!!local.installed[b.id]) - Number(!!local.installed[a.id]) || (a.language ?? '').localeCompare(b.language ?? ''));
	const gameDepots = byKind('game');
	const languageDepots = byKind('language');
	const dlcDepots = byKind('dlc');
	const versions = info ? planVersions(info, local.installed) : [];

	const running = jobs.find((j) => j.state === 'running');
	const queued = jobs.filter((j) => j.state === 'queued');
	const latest = running ?? jobs.find((j) => j.state !== 'queued');

	const depotList = (list: Depot[]) =>
		list.map((d) => (
			<DepotBlock
				key={d.id}
				appid={appid}
				depot={d}
				entries={history[d.id] ?? []}
				installedGid={local.installed[d.id]}
				open={!!open[d.id]}
				onToggle={() => setOpen((o) => ({ ...o, [d.id]: !o[d.id] }))}
				jobs={jobs}
				doc={doc}
				onHistory={setHistory}
			/>
		));

	const tabs: { id: Tab; label: string; count: number }[] = [
		{ id: 'versions', label: 'Versions', count: versions.length },
		{ id: 'languages', label: 'Languages', count: languageDepots.length },
		{ id: 'dlc', label: 'DLC', count: dlcDepots.length },
	];

	return (
		<>
			<div className="ov-head">
				<div className="ov-title">
					Old versions <span className="ov-sub">{name}</span>
				</div>
				<button className="ov-btn" onClick={load} disabled={loading}>
					Refresh
				</button>
				<button className="ov-btn" onClick={onClose} title="Close">
					✕
				</button>
			</div>
			<div className="ov-tabs">
				{tabs.map((t) => (
					<button key={t.id} className={'ov-tab' + (tab === t.id ? ' ov-tab-on' : '')} onClick={() => setTab(t.id)}>
						{t.label} <span className="ov-sub">{t.count}</span>
					</button>
				))}
				<span style={{ flex: 1 }} />
				{(hiddenCount > 0 || allOS) && (
					<label className="ov-check">
						<input type="checkbox" checked={allOS} onChange={(e) => setAllOS(e.currentTarget.checked)} />
						Other platforms{hiddenCount ? ` (${hiddenCount})` : ''}
					</label>
				)}
			</div>
			<div className="ov-body">
				{!consoleOk && (
					<div className="ov-status ov-error">
						This Steam version doesn't let plugins use the console. The Copy buttons still work: paste the command into the
						console.
					</div>
				)}
				{loading && <div className="ov-status">Reading depots from Steam…</div>}
				{error && <div className="ov-status ov-error">{error}</div>}

				{!loading && !error && tab === 'versions' && (
					<>
						<div className="ov-section">Whole versions</div>
						<div className="ov-hint">
							Every branch Steam still has for this game. Download gets the game files plus the languages and DLC you have
							installed, at that version.
						</div>
						<div className="ov-list">
							{versions.length === 0 && <div className="ov-empty">Steam lists no branches for this game.</div>}
							{versions.map((p) => (
								<VersionRow key={p.branch.name} appid={appid} plan={p} installed={local.installed} jobs={jobs} doc={doc} />
							))}
						</div>
						<div className="ov-section">Game files, every known version</div>
						<div className="ov-hint">
							For anything older than the branches above, open a depot and import its full list from SteamDB.
						</div>
						{depotList(gameDepots)}
					</>
				)}
				{!loading && !error && tab === 'languages' && (
					<>
						<div className="ov-hint">Voice and text packs. Most games keep English in the main game files.</div>
						{languageDepots.length === 0 && <div className="ov-status">No separate language depots.</div>}
						{depotList(languageDepots)}
					</>
				)}
				{!loading && !error && tab === 'dlc' && (
					<>
						{dlcDepots.length === 0 && <div className="ov-status">No DLC depots.</div>}
						{depotList(dlcDepots)}
					</>
				)}
			</div>
			<div className="ov-foot">
				{latest && (
					<>
						<div className="ov-foot-row">
							<span style={{ flex: 1 }}>
								{running
									? `Downloading depot ${running.depot}…` + (queued.length ? ` ${queued.length} more queued.` : '') + ' No progress bar, sorry.'
									: latest.state === 'done'
										? `Depot ${latest.depot} is done.`
										: `Depot ${latest.depot} failed.`}
							</span>
							{queued.length > 0 && (
								<button className="ov-btn" onClick={() => cancelQueued(appid)}>
									Cancel queue
								</button>
							)}
							{latest.path && (
								<button className="ov-btn" onClick={() => openFolder(latest.path!)}>
									Open folder
								</button>
							)}
						</div>
						{latest.lines.length > 0 && <div className="ov-log">{latest.lines.slice(-4).join('\n')}</div>}
					</>
				)}
				<div className="ov-foot-row">
					<span style={{ flex: 1 }}>Downloads go to {contentFolder || 'steamapps\\content'}</span>
					{contentFolder && (local.downloads.length > 0 || jobs.some((j) => j.state === 'done')) && (
						<button className="ov-btn" onClick={() => openFolder(contentFolder)}>
							Open
						</button>
					)}
					<button className="ov-btn" onClick={openSteamConsole}>
						Console
					</button>
				</div>
			</div>
		</>
	);
}
