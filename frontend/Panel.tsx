import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppHistory, HistoryEntry, addManual, loadHistory, recordSeen, removeEntry } from './history';
import { getJobs, Job, startDownload, subscribe } from './downloads';
import {
	AppInfo,
	Depot,
	appName,
	canReadConsole,
	copyText,
	downloadCommand,
	hasConsole,
	openFolder,
	openInBrowser,
	openSteamConsole,
	readAppInfo,
} from './steam';

declare const backend: {
	GetLocalInfo(appid: number): Promise<any>;
	GetContentFolder(appid: number): Promise<any>;
};

interface LocalInfo {
	installed: { [depot: string]: string };
	installdir?: string;
	downloads: { depot: string; path: string }[];
}

async function getLocalInfo(appid: number): Promise<LocalInfo> {
	try {
		let r = await backend.GetLocalInfo(appid);
		if (typeof r === 'string') r = JSON.parse(r);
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

const fmtDate = (sec?: number) => (sec ? new Date(sec * 1000).toLocaleDateString() : '');

function fmtSize(bytes?: string) {
	const n = Number(bytes);
	if (!n) return '';
	if (n >= 1e9) return (n / 1e9).toFixed(1) + ' GB';
	if (n >= 1e6) return (n / 1e6).toFixed(0) + ' MB';
	return (n / 1e3).toFixed(0) + ' KB';
}

function depotLabel(d: Depot) {
	const parts: string[] = [];
	if (d.name) parts.push(d.name);
	if (d.oslist) parts.push(d.oslist);
	if (d.osarch) parts.push(d.osarch + '-bit');
	if (d.language) parts.push(d.language);
	if (d.dlcappid) parts.push('DLC ' + d.dlcappid);
	return parts.join(' · ');
}

function useJobs(): Job[] {
	const [, setTick] = useState(0);
	useEffect(() => subscribe(() => setTick((t) => t + 1)), []);
	return getJobs();
}

interface RowProps {
	appid: number;
	depot: Depot;
	entry: HistoryEntry;
	installedGid?: string;
	publicGid?: string;
	running: boolean;
	doc: Document;
	onRemove: () => void;
}

function ManifestRow({ appid, depot, entry, installedGid, publicGid, running, doc, onRemove }: RowProps) {
	const [copied, setCopied] = useState(false);
	const tags: { text: string; cls?: string }[] = [];
	if (entry.gid === installedGid) tags.push({ text: 'installed', cls: 'ov-installed' });
	if (entry.branch) tags.push({ text: entry.gid === publicGid ? 'public now' : entry.branch });
	if (entry.buildid) tags.push({ text: 'build ' + entry.buildid });
	if (entry.source === 'manual') tags.push({ text: entry.note || 'added by you', cls: 'ov-manual' });
	const date = entry.timeupdated ?? entry.firstSeen;
	if (date) tags.push({ text: (entry.timeupdated ? 'updated ' : 'seen ') + fmtDate(date) });

	return (
		<div className="ov-row">
			<span className="ov-gid">{entry.gid}</span>
			<span className="ov-tags">
				{tags.map((t, i) => (
					<span key={i} className={'ov-tag ' + (t.cls ?? '')}>
						{t.text}
					</span>
				))}
			</span>
			<button
				className="ov-btn"
				title="Copy the download_depot command"
				onClick={async () => {
					setCopied(await copyText(downloadCommand(appid, depot.id, entry.gid), doc));
					setTimeout(() => setCopied(false), 1500);
				}}
			>
				{copied ? 'Copied' : 'Copy'}
			</button>
			{entry.source === 'manual' && (
				<button className="ov-btn" title="Remove from the list" onClick={onRemove}>
					✕
				</button>
			)}
			<button className="ov-btn ov-primary" disabled={running} onClick={() => startDownload(appid, depot.id, entry.gid)}>
				{running ? 'Downloading' : 'Download'}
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

function DepotBlock({ appid, depot, entries, installedGid, open, onToggle, jobs, doc, onHistory }: DepotProps) {
	const [input, setInput] = useState('');
	const publicGid = depot.manifests.find((m) => m.branch === 'public')?.gid;
	const gid = input.trim();
	const valid = /^\d{5,20}$/.test(gid);
	const size = fmtSize(depot.manifests.find((m) => m.branch === 'public')?.size);

	const sorted = useMemo(
		() => [...entries].sort((a, b) => (b.timeupdated ?? b.firstSeen) - (a.timeupdated ?? a.firstSeen)),
		[entries],
	);

	return (
		<div className="ov-depot">
			<div className="ov-depot-head" onClick={onToggle}>
				<span className="ov-caret">{open ? '▾' : '▸'}</span>
				<span className="ov-depot-id">{depot.id}</span>
				<span className="ov-depot-meta">{[depotLabel(depot), size].filter(Boolean).join(' · ')}</span>
				<span className="ov-count">{entries.length} known</span>
			</div>
			{open && (
				<div className="ov-list">
					{sorted.length === 0 && <div className="ov-empty">No manifests known yet. Paste one below.</div>}
					{sorted.map((e) => (
						<ManifestRow
							key={e.gid}
							appid={appid}
							depot={depot}
							entry={e}
							installedGid={installedGid}
							publicGid={publicGid}
							doc={doc}
							running={jobs.some((j) => j.depot === depot.id && j.manifest === e.gid && j.state === 'running')}
							onRemove={async () => onHistory(await removeEntry(appid, depot.id, e.gid))}
						/>
					))}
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
					<button className="ov-btn ov-link" onClick={() => openInBrowser(`https://steamdb.info/depot/${depot.id}/manifests/`)}>
						Find older manifest IDs on SteamDB ↗
					</button>
				</div>
			)}
		</div>
	);
}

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
			setHistory(await recordSeen(ai, loc.installed));
			setOpen((o) => {
				if (Object.keys(o).length) return o;
				const first = ai.depots.find((d) => loc.installed[d.id]) ?? ai.depots[0];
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
	const running = jobs.filter((j) => j.state === 'running');
	const latest = jobs[0];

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
			<div className="ov-body">
				{!consoleOk && (
					<div className="ov-status ov-error">
						This Steam version doesn't let plugins use the console. The Copy buttons still work: paste the command into the
						console.
					</div>
				)}
				{loading && <div className="ov-status">Reading depots from Steam…</div>}
				{error && <div className="ov-status ov-error">{error}</div>}
				{!loading && !error && depots.length === 0 && <div className="ov-status">Steam lists no depots for this app.</div>}
				{depots.map((d) => (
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
				))}
			</div>
			<div className="ov-foot">
				{latest && (
					<>
						<div className="ov-foot-row">
							<span style={{ flex: 1 }}>
								{running.length
									? `Downloading depot ${running.map((j) => j.depot).join(', ')}… This can take a while and shows no progress bar.`
									: latest.state === 'done'
										? `Depot ${latest.depot} is done.`
										: `Depot ${latest.depot} failed.`}
							</span>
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
					{contentFolder && local.downloads.length > 0 && (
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
