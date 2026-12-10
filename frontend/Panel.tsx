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
import { cancelQueued, getJobs, Job, jobProgress, queueDownloads, subscribe } from './downloads';
import { errorText, getFileJob, installDownloads, isBusy, restoreBackup, subscribeFiles } from './installer';
import { dateLocale, t } from './i18n';
import { loadPatches, Patch, patchFor, shortName, VERSION } from './news';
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
	setUpdateOnLaunch,
} from './steam';

declare const backend: {
	GetLocalInfo(appid: number): Promise<any>;
	GetContentFolder(appid: number): Promise<any>;
	GetSeenManifests(depots: string): Promise<any>;
	DeleteBackup(appid: number, backup: string): Promise<any>;
};

interface Download {
	depot: string;
	path: string;
	manifest?: string;
	files: number;
	bytes: number;
}

interface Backup {
	id: string;
	label?: string;
	created?: number;
	depots: { depot: string; manifest?: string }[];
	replaced: number;
	added: number;
	finished: boolean;
}

interface LocalInfo {
	installed: { [depot: string]: string };
	installdir?: string;
	lastupdated?: number;
	downloads: Download[];
	backups: Backup[];
}

const parseJSON = (r: any) => (typeof r === 'string' ? JSON.parse(r) : r);
const arr = (v: any) => (Array.isArray(v) ? v : []);

async function getLocalInfo(appid: number): Promise<LocalInfo> {
	try {
		const r = parseJSON(await backend.GetLocalInfo(appid));
		return {
			installed: r?.installed && !Array.isArray(r.installed) ? r.installed : {},
			installdir: r?.installdir ?? undefined,
			lastupdated: Number(r?.lastupdated) || undefined,
			downloads: arr(r?.downloads).map((d: any) => ({ ...d, depot: String(d.depot), manifest: d.manifest ? String(d.manifest) : undefined })),
			backups: arr(r?.backups).map((b: any) => ({ ...b, depots: arr(b.depots) })),
		};
	} catch (e) {
		console.warn('[Old Versions] GetLocalInfo failed', e);
		return { installed: {}, downloads: [], backups: [] };
	}
}

/** Manifests Steam's logs and depotcache on this PC know about. */
async function getSeen(depots: string[]): Promise<{ [depot: string]: FoundManifest[] }> {
	const out: { [depot: string]: FoundManifest[] } = {};
	try {
		const list = parseJSON(await backend.GetSeenManifests(depots.join(',')));
		for (const x of arr(list)) {
			const time =
				typeof x.time === 'number' ? x.time * 1000 : typeof x.time === 'string' ? new Date(x.time.replace(' ', 'T')).getTime() : NaN;
			(out[x.depot] ??= []).push({
				gid: String(x.gid),
				source: x.source === 'depotcache' ? 'depotcache' : 'pc',
				date: Number.isFinite(time) ? Math.floor(time / 1000) : undefined,
			});
		}
	} catch (e) {
		console.warn('[Old Versions] GetSeenManifests failed', e);
	}
	return out;
}

const fmtDate = (sec?: number) =>
	sec ? new Date(sec * 1000).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';

function fmtSize(bytes?: number | string) {
	const n = Number(bytes);
	if (!n) return '';
	if (n >= 1e9) return (n / 1e9).toFixed(1) + ' GB';
	if (n >= 1e6) return (n / 1e6).toFixed(0) + ' MB';
	return Math.max(1, Math.round(n / 1e3)) + ' KB';
}

function depotLabel(d?: Depot, id?: string) {
	if (!d) return t('depot', id ?? '');
	const parts: string[] = [];
	if (d.dlcappid) parts.push(appName(Number(d.dlcappid)) ?? 'DLC ' + d.dlcappid);
	if (d.name && !d.dlcappid) parts.push(d.name);
	if (d.language) parts.push(d.language);
	if (d.oslist) parts.push(d.oslist);
	if (d.osarch) parts.push(d.osarch + '-bit');
	return parts.join(' · ') || t('depot', d.id);
}

function useJobs(): Job[] {
	const [, setTick] = useState(0);
	useEffect(() => subscribe(() => setTick((n) => n + 1)), []);
	return getJobs();
}

function useFileJob() {
	const [, setTick] = useState(0);
	useEffect(() => subscribeFiles(() => setTick((n) => n + 1)), []);
	return getFileJob();
}

function deltaWanted(): boolean {
	return localStorage.getItem('old-versions-delta') !== '0';
}

const SOURCE_TAG: { [k: string]: string } = {
	pc: 'tagSeenPC',
	depotcache: 'tagDepotcache',
	steamdb: 'tagSteamDB',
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
			{copied ? t('copied') : t('copy')}
		</button>
	);
}

/**
 * Old branches get their date from when the branch was last touched, not when the build came out,
 * so they are named after their own description instead of the news.
 */
function branchPatch(patches: Patch[], name: string | undefined, description: string | undefined, date?: number): Patch | undefined {
	if (description && VERSION.test(description)) return { name: shortName(description), title: description, date: date ?? 0, url: '' };
	if (!name || name === 'public') return patchFor(patches, date);
	return undefined;
}

function PatchTag({ patch }: { patch?: Patch }) {
	if (!patch) return null;
	return (
		<span className="ov-tag ov-patch" title={patch.title} onClick={() => patch.url && openInBrowser(patch.url)}>
			{patch.name}
		</span>
	);
}

function Bar({ value }: { value: number | null }) {
	return (
		<div className="ov-bar">
			<div className={'ov-bar-fill' + (value === null ? ' ov-bar-busy' : '')} style={{ width: value === null ? '30%' : Math.round(value * 100) + '%' }} />
		</div>
	);
}

/** Two clicks: the first one asks, the second one does it. */
function ConfirmButton({ label, confirm, onConfirm, disabled, primary }: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean; primary?: boolean }) {
	const [asking, setAsking] = useState(false);
	useEffect(() => {
		if (!asking) return undefined;
		const id = setTimeout(() => setAsking(false), 5000);
		return () => clearTimeout(id);
	}, [asking]);
	return (
		<button
			className={'ov-btn' + (primary || asking ? ' ov-primary' : '') + (asking ? ' ov-asking' : '')}
			disabled={disabled}
			onClick={() => {
				if (!asking) return setAsking(true);
				setAsking(false);
				onConfirm();
			}}
		>
			{asking ? confirm : label}
		</button>
	);
}

interface Ctx {
	appid: number;
	doc: Document;
	jobs: Job[];
	patches: Patch[];
	/** What is in the game folder right now, per depot. */
	current: { [depot: string]: string };
	delta: boolean;
	branches: Branch[];
}

const isQueued = (jobs: Job[], depot: string, gid: string) =>
	jobs.some((j) => j.depot === depot && j.manifest === gid && (j.state === 'running' || j.state === 'queued'));

function ManifestRow({ ctx, depot, entry, publicGid, onRemove }: { ctx: Ctx; depot: Depot; entry: HistoryEntry; publicGid?: string; onRemove: () => void }) {
	const branchDesc = ctx.branches.find((b) => b.name === entry.branch)?.description;
	const { appid, doc, jobs, current } = ctx;
	const tags: { text: string; cls?: string }[] = [];
	const sources = entrySources(entry);
	if (entry.gid === current[depot.id]) tags.push({ text: t('tagInstalled'), cls: 'ov-installed' });
	if (entry.branch) tags.push({ text: entry.gid === publicGid ? t('tagPublicNow') : entry.branch });
	if (entry.buildid) tags.push({ text: t('build', entry.buildid) });
	for (const s of sources) if (SOURCE_TAG[s]) tags.push({ text: t(SOURCE_TAG[s] as any) });
	if (sources.includes('manual')) tags.push({ text: entry.note || t('tagManual'), cls: 'ov-manual' });
	const busy = isQueued(jobs, depot.id, entry.gid);
	const delta = ctx.delta ? current[depot.id] : undefined;

	return (
		<div className="ov-row">
			<span className="ov-date">{fmtDate(entryDate(entry))}</span>
			<span className="ov-gid">{entry.gid}</span>
			<span className="ov-tags">
				<PatchTag patch={entry.date ? patchFor(ctx.patches, entry.date) : !entry.branch ? patchFor(ctx.patches, entryDate(entry)) : branchPatch(ctx.patches, entry.branch, branchDesc, entry.timeupdated)} />
				{tags.map((tag, i) => (
					<span key={i} className={'ov-tag ' + (tag.cls ?? '')}>
						{tag.text}
					</span>
				))}
			</span>
			<CopyButton text={downloadCommand(appid, depot.id, entry.gid, delta)} doc={doc} title={t('copyTitle')} />
			{sources.length === 1 && sources[0] === 'manual' && (
				<button className="ov-btn" title={t('removeTitle')} onClick={onRemove}>
					✕
				</button>
			)}
			<button
				className="ov-btn ov-primary"
				disabled={busy || entry.gid === current[depot.id]}
				onClick={() => queueDownloads(appid, [{ depot: depot.id, manifest: entry.gid, delta, size: depot.manifests.find((m) => m.gid === entry.gid)?.size }])}
			>
				{busy ? t('queued') : t('download')}
			</button>
		</div>
	);
}

const SHOW_FIRST = 12;

function DepotBlock({ ctx, depot, entries, open, onToggle, onHistory }: { ctx: Ctx; depot: Depot; entries: HistoryEntry[]; open: boolean; onToggle: () => void; onHistory: (h: AppHistory) => void }) {
	const { appid } = ctx;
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
				{ctx.current[depot.id] && <span className="ov-tag ov-installed">{t('tagInstalled')}</span>}
				<span className="ov-count">{oldest ? t('knownBackTo', String(entries.length), oldest) : t('known', String(entries.length))}</span>
			</div>
			{open && (
				<div className="ov-list">
					{sorted.length === 0 && <div className="ov-empty">{t('noManifests')}</div>}
					{shown.map((e) => (
						<ManifestRow key={e.gid} ctx={ctx} depot={depot} entry={e} publicGid={publicGid} onRemove={async () => onHistory(await removeEntry(appid, depot.id, e.gid))} />
					))}
					{sorted.length > SHOW_FIRST && (
						<button className="ov-btn ov-link" onClick={() => setShowAll(!showAll)}>
							{showAll ? t('showFewer') : t('showAll', String(sorted.length))}
						</button>
					)}
					<div className="ov-add">
						<input
							className="ov-input"
							placeholder={t('pasteId')}
							value={input}
							onChange={(e) => setInput(e.currentTarget.value.replace(/[^\d]/g, ''))}
							onKeyDown={(e) => e.stopPropagation()}
						/>
						<button
							className="ov-btn"
							disabled={!valid}
							title={t('saveTitle')}
							onClick={async () => {
								onHistory(await addManual(appid, depot.id, gid));
								setInput('');
							}}
						>
							{t('save')}
						</button>
						<button
							className="ov-btn ov-primary"
							disabled={!valid}
							onClick={async () => {
								onHistory(await addManual(appid, depot.id, gid));
								queueDownloads(appid, [{ depot: depot.id, manifest: gid, delta: ctx.delta ? ctx.current[depot.id] : undefined }]);
								setInput('');
							}}
						>
							{t('download')}
						</button>
					</div>
					<div className="ov-links">
						<button className="ov-btn ov-link" onClick={() => setImporting(!importing)}>
							{importing ? t('closeImport') : t('importOpen')}
						</button>
					</div>
					{importing && (
						<div className="ov-import">
							<div>
								1.{' '}
								<button className="ov-btn ov-link ov-inline" onClick={() => openInBrowser(`https://steamdb.info/depot/${depot.id}/manifests/`)}>
									{t('importStep1')} ↗
								</button>
								<br />
								2. {t('importStep2')}
								<br />
								3. {t('importStep3')}
							</div>
							<textarea
								className="ov-input ov-textarea"
								placeholder={t('importPlaceholder')}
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
										setImportMsg(count ? t('importFound', String(count)) : t('importNone'));
										if (count) {
											setPasted('');
											setShowAll(true);
										}
									}}
								>
									{t('import')}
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

function VersionRow({ ctx, plan, downloads, onInstall }: { ctx: Ctx; plan: VersionPlan; downloads: Download[]; onInstall: (depots: string[], label: string) => void }) {
	const { appid, doc, jobs, current } = ctx;
	const { branch, files } = plan;
	const total = files.reduce((s, f) => s + (Number(f.size) || 0), 0);
	const isCurrent = files.every((f) => current[f.depot.id] === f.gid);
	const busy = files.some((f) => isQueued(jobs, f.depot.id, f.gid));
	const delta = (depot: string) => (ctx.delta ? current[depot] : undefined);
	const commands = files.map((f) => downloadCommand(appid, f.depot.id, f.gid, delta(f.depot.id))).join('\n');
	const ready = !isCurrent && files.every((f) => current[f.depot.id] === f.gid || downloads.some((d) => d.depot === f.depot.id && d.manifest === f.gid));
	const missing = files.filter((f) => current[f.depot.id] !== f.gid);

	return (
		<div className="ov-row ov-version">
			<span className="ov-date">{fmtDate(branch.timeupdated)}</span>
			<span className="ov-version-name">
				{branch.name}
				{branch.description && <span className="ov-sub"> {branch.description}</span>}
			</span>
			<span className="ov-tags">
				<PatchTag patch={branchPatch(ctx.patches, branch.name, branch.description, branch.timeupdated)} />
				{isCurrent && <span className="ov-tag ov-installed">{t('tagInstalled')}</span>}
				{branch.buildid && <span className="ov-tag">{t('build', branch.buildid)}</span>}
				<span className="ov-tag" title={files.map((f) => f.depot.id).join(', ')}>
					{t(files.length === 1 ? 'depotCount1' : 'depotCount', String(files.length))}
					{total && !ctx.delta ? ', ' + fmtSize(total) : ''}
				</span>
				{branch.pwdrequired && <span className="ov-tag ov-warn">{t('needsPassword')}</span>}
			</span>
			<CopyButton text={commands} doc={doc} title={t('copyAllTitle')} />
			{ready ? (
				<button className="ov-btn ov-primary" disabled={isBusy()} onClick={() => onInstall(missing.map((f) => f.depot.id), branch.name)}>
					{t('install')}
				</button>
			) : (
				<button
					className="ov-btn ov-primary"
					disabled={busy || isCurrent || branch.pwdrequired}
					onClick={() => queueDownloads(appid, missing.map((f) => ({ depot: f.depot.id, manifest: f.gid, delta: delta(f.depot.id), size: f.size })))}
				>
					{busy ? t('queued') : t('download')}
				</button>
			)}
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
	const [local, setLocal] = useState<LocalInfo>({ installed: {}, downloads: [], backups: [] });
	const [history, setHistory] = useState<AppHistory>({});
	const [patches, setPatches] = useState<Patch[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [open, setOpen] = useState<{ [depot: string]: boolean }>({});
	const [tab, setTab] = useState<Tab>('versions');
	const [allOS, setAllOS] = useState(false);
	const [delta, setDelta] = useState(deltaWanted());
	const [notice, setNotice] = useState<string | null>(null);
	const [contentFolder, setContentFolder] = useState<string>('');
	const jobs = useJobs().filter((j) => j.appid === appid);
	const fileJob = useFileJob();
	const consoleOk = hasConsole() && canReadConsole();

	const refreshLocal = useCallback(async () => {
		const loc = await getLocalInfo(appid);
		setLocal(loc);
		return loc;
	}, [appid]);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		loadPatches(appid).then(setPatches);
		const [loc, folder] = await Promise.all([refreshLocal(), backend.GetContentFolder(appid).catch(() => '')]);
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
	}, [appid, refreshLocal]);

	useEffect(() => {
		load();
	}, [load]);

	// a finished download shows up in the Downloaded list
	const doneCount = jobs.filter((j) => j.state === 'done').length;
	useEffect(() => {
		if (doneCount) refreshLocal();
	}, [doneCount, refreshLocal]);

	const name = info?.name ?? appName(appid) ?? `App ${appid}`;
	const depots = info?.depots ?? [];
	const depotById = (id: string) => depots.find((d) => d.id === id);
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

	// Backups made after Steam last updated the game still describe what is in the folder.
	const liveBackups = local.backups.filter((b) => !local.lastupdated || !b.created || b.created > local.lastupdated);
	const current: { [depot: string]: string } = { ...local.installed };
	for (const b of [...liveBackups].reverse()) for (const d of b.depots) if (d.manifest) current[d.depot] = d.manifest;
	for (const b of liveBackups) for (const d of b.depots) if (!d.manifest) delete current[d.depot];

	const ctx: Ctx = { appid, doc, jobs, patches, current, delta, branches: info?.branches ?? [] };

	const running = jobs.find((j) => j.state === 'running');
	const queued = jobs.filter((j) => j.state === 'queued');
	const latest = running ?? jobs.find((j) => j.state !== 'queued');
	const progress = running ? jobProgress(running) : null;

	const install = async (depotIds: string[], label: string) => {
		setNotice(null);
		const job = await installDownloads(appid, depotIds, label);
		await refreshLocal();
		if (!job.error) setNotice(setUpdateOnLaunch(appid) ? t('installedNotice') : t('installedNoticeNoSetting'));
	};

	const restore = async (b: Backup) => {
		setNotice(null);
		await restoreBackup(appid, b.id, b.label ?? '');
		await refreshLocal();
	};

	const downloadLabel = (d: Download) => {
		const h = d.manifest ? history[d.depot]?.find((e) => e.gid === d.manifest) : undefined;
		const patch = patchFor(patches, h ? entryDate(h) : undefined);
		return { h, patch };
	};

	const depotList = (list: Depot[]) =>
		list.map((d) => (
			<DepotBlock
				key={d.id}
				ctx={ctx}
				depot={d}
				entries={history[d.id] ?? []}
				open={!!open[d.id]}
				onToggle={() => setOpen((o) => ({ ...o, [d.id]: !o[d.id] }))}
				onHistory={setHistory}
			/>
		));

	const tabs: { id: Tab; label: string; count: number }[] = [
		{ id: 'versions', label: t('tabVersions'), count: versions.length },
		{ id: 'languages', label: t('tabLanguages'), count: languageDepots.length },
		{ id: 'dlc', label: t('tabDLC'), count: dlcDepots.length },
	];

	const downloadedSection = local.downloads.length > 0 && (
		<>
			<div className="ov-section">{t('downloaded')}</div>
			<div className="ov-hint">{t('downloadedHint')}</div>
			<div className="ov-list">
				{local.downloads.map((d) => {
					const { h, patch } = downloadLabel(d);
					return (
						<div className="ov-row" key={d.depot}>
							<span className="ov-date">{fmtDate(h ? entryDate(h) : undefined)}</span>
							<span className="ov-version-name">
								{depotLabel(depotById(d.depot), d.depot)}
								<span className="ov-sub"> {d.manifest ?? t('unknownVersion')}</span>
							</span>
							<span className="ov-tags">
								<PatchTag patch={patch} />
								<span className="ov-tag">{t(d.files === 1 ? 'files1' : 'files', String(d.files)) + ', ' + fmtSize(d.bytes)}</span>
							</span>
							<button className="ov-btn" onClick={() => openFolder(d.path)}>
								{t('openFolder')}
							</button>
						</div>
					);
				})}
				<div className="ov-add">
					<span className="ov-sub" style={{ flex: 1 }}>
						{t('installHint')}
					</span>
					<ConfirmButton
						primary
						label={t('installAll')}
						confirm={t('installConfirm')}
						disabled={isBusy() || !local.installdir}
						onConfirm={() =>
							install(
								local.downloads.map((d) => d.depot),
								local.downloads.map((d) => downloadLabel(d).patch?.name ?? d.manifest ?? d.depot).filter((v, i, a) => a.indexOf(v) === i).join(', '),
							)
						}
					/>
				</div>
			</div>
		</>
	);

	const backupSection = local.backups.length > 0 && (
		<>
			<div className="ov-section">{t('backups')}</div>
			<div className="ov-hint">{t('backupsHint')}</div>
			<div className="ov-list">
				{local.backups.map((b, i) => {
					const stale = !liveBackups.includes(b);
					return (
						<div className="ov-row" key={b.id}>
							<span className="ov-date">{fmtDate(b.created)}</span>
							<span className="ov-version-name">
								{b.label || b.id}
								<span className="ov-sub"> {t('replacedFiles', String(b.replaced), String(b.added))}</span>
							</span>
							<span className="ov-tags">
								{!b.finished && <span className="ov-tag ov-warn">{t('tagUnfinished')}</span>}
								{stale && <span className="ov-tag">{t('tagStale')}</span>}
							</span>
							<ConfirmButton
								label={t('deleteBackup')}
								confirm={t('deleteConfirm')}
								disabled={isBusy()}
								onConfirm={async () => {
									await backend.DeleteBackup(appid, b.id);
									refreshLocal();
								}}
							/>
							{i === 0 && !stale && (
								<ConfirmButton primary label={t('restore')} confirm={t('restoreConfirm')} disabled={isBusy()} onConfirm={() => restore(b)} />
							)}
						</div>
					);
				})}
			</div>
		</>
	);

	return (
		<>
			<div className="ov-head">
				<div className="ov-title">
					{t('title')} <span className="ov-sub">{name}</span>
				</div>
				<button className="ov-btn" onClick={load} disabled={loading}>
					{t('refresh')}
				</button>
				<button className="ov-btn" onClick={onClose} title={t('close')}>
					✕
				</button>
			</div>
			<div className="ov-tabs">
				{tabs.map((tb) => (
					<button key={tb.id} className={'ov-tab' + (tab === tb.id ? ' ov-tab-on' : '')} onClick={() => setTab(tb.id)}>
						{tb.label} <span className="ov-sub">{tb.count}</span>
					</button>
				))}
				<span style={{ flex: 1 }} />
				<label className="ov-check" title={t('deltaTitle')}>
					<input
						type="checkbox"
						checked={delta}
						onChange={(e) => {
							const on = e.currentTarget.checked;
							localStorage.setItem('old-versions-delta', on ? '1' : '0');
							setDelta(on);
						}}
					/>
					{t('deltaLabel')}
				</label>
				{(hiddenCount > 0 || allOS) && (
					<label className="ov-check">
						<input type="checkbox" checked={allOS} onChange={(e) => setAllOS(e.currentTarget.checked)} />
						{hiddenCount ? t('otherPlatformsN', String(hiddenCount)) : t('otherPlatforms')}
					</label>
				)}
			</div>
			<div className="ov-body">
				{!consoleOk && <div className="ov-status ov-error">{t('noConsole')}</div>}
				{notice && (
					<div className="ov-status ov-notice">
						{notice}{' '}
						{local.installdir && (
							<button className="ov-btn ov-link ov-inline" onClick={() => openFolder(local.installdir!)}>
								{t('openGameFolder')}
							</button>
						)}
					</div>
				)}
				{loading && <div className="ov-status">{t('loading')}</div>}
				{error && <div className="ov-status ov-error">{error}</div>}

				{!loading && !error && tab === 'versions' && (
					<>
						{downloadedSection}
						{backupSection}
						<div className="ov-section">{t('wholeVersions')}</div>
						<div className="ov-hint">{t('wholeVersionsHint')}</div>
						<div className="ov-list">
							{versions.length === 0 && <div className="ov-empty">{t('noBranches')}</div>}
							{versions.map((p) => (
								<VersionRow key={p.branch.name} ctx={ctx} plan={p} downloads={local.downloads} onInstall={install} />
							))}
						</div>
						<div className="ov-section">{t('gameFiles')}</div>
						<div className="ov-hint">{t('gameFilesHint')}</div>
						{depotList(gameDepots)}
					</>
				)}
				{!loading && !error && tab === 'languages' && (
					<>
						<div className="ov-hint">{t('languagesHint')}</div>
						{languageDepots.length === 0 && <div className="ov-status">{t('noLanguages')}</div>}
						{depotList(languageDepots)}
					</>
				)}
				{!loading && !error && tab === 'dlc' && (
					<>
						{dlcDepots.length === 0 && <div className="ov-status">{t('noDLC')}</div>}
						{depotList(dlcDepots)}
					</>
				)}
			</div>
			<div className="ov-foot">
				{fileJob && fileJob.appid === appid && (
					<>
						<div className="ov-foot-row">
							<span style={{ flex: 1 }} className={fileJob.error ? 'ov-error' : ''}>
								{fileJob.error
									? errorText(fileJob.error, fileJob.file)
									: fileJob.done
										? fileJob.kind === 'install'
											? t('installDone')
											: t('restoreDone')
										: t(fileJob.kind === 'install' ? 'installing' : 'restoring', String(fileJob.filesDone), String(fileJob.filesTotal))}
							</span>
						</div>
						{!fileJob.done && <Bar value={fileJob.filesTotal ? fileJob.filesDone / fileJob.filesTotal : null} />}
					</>
				)}
				{latest && (
					<>
						<div className="ov-foot-row">
							<span style={{ flex: 1 }}>
								{running
									? (running.knownBytes && !running.delta
											? t('downloadingOf', running.depot, fmtSize(running.bytesNow) || '0 MB', fmtSize(running.knownBytes), String(Math.round((progress ?? 0) * 100)))
											: progress !== null
												? t('downloadingSoFar', running.depot, fmtSize(running.bytesNow) || '0 MB', String(Math.round(progress * 100)))
												: t('downloading', running.depot)) + (queued.length ? ' ' + t('moreQueued', String(queued.length)) : '')
									: latest.state === 'done'
										? t('depotDone', latest.depot)
										: t('depotFailed', latest.depot)}
							</span>
							{queued.length > 0 && (
								<button className="ov-btn" onClick={() => cancelQueued(appid)}>
									{t('cancelQueue')}
								</button>
							)}
							{latest.path && (
								<button className="ov-btn" onClick={() => openFolder(latest.path!)}>
									{t('openFolder')}
								</button>
							)}
						</div>
						{running && <Bar value={progress} />}
						{latest.lines.length > 0 && <div className="ov-log">{latest.lines.slice(-4).join('\n')}</div>}
					</>
				)}
				<div className="ov-foot-row">
					<span style={{ flex: 1 }}>{t('downloadsGoTo', contentFolder || 'steamapps\\content')}</span>
					{contentFolder && (local.downloads.length > 0 || jobs.some((j) => j.state === 'done')) && (
						<button className="ov-btn" onClick={() => openFolder(contentFolder)}>
							{t('open')}
						</button>
					)}
					<button className="ov-btn" onClick={openSteamConsole}>
						{t('console')}
					</button>
				</div>
			</div>
		</>
	);
}
