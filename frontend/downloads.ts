// Runs download_depot commands one after another and follows them through Steam's console output.

import { toaster } from 'millennium';
import { t } from './i18n';
import { downloadCommand, execCommand, onConsoleOutput } from './steam';

declare const backend: {
	GetDownloadSize(appid: number, depot: string): Promise<any>;
	MarkDownload(appid: number, depot: string, manifest: string): Promise<any>;
};

export interface Job {
	appid: number;
	depot: string;
	manifest: string;
	/** Installed manifest to diff against, so only changed files come down. */
	delta?: string;
	state: 'queued' | 'running' | 'done' | 'failed';
	lines: string[];
	path?: string;
	started: number;
	/** From Steam's "Downloading depot X (N files, M MB)" line. */
	expectedBytes?: number;
	expectedFiles?: number;
	bytesNow?: number;
	filesNow?: number;
	/** Size of the whole version on disk, from Steam's app info. Only known for branch manifests. */
	knownBytes?: number;
}

const jobs: Job[] = [];
const listeners = new Set<() => void>();
let stopListening: (() => void) | null = null;
let poll: ReturnType<typeof setInterval> | null = null;

const notify = () => listeners.forEach((l) => l());

export function subscribe(cb: () => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}

export function getJobs(): Job[] {
	return jobs;
}

/**
 * 0 to 1, or null if it can't be told yet. Steam's own size is the compressed download, so
 * it can't be compared with what lands on disk. The real size is only known for versions
 * a branch points to, otherwise the file count is the best guess.
 */
export function jobProgress(j: Job): number | null {
	if (j.state === 'done') return 1;
	if (j.knownBytes && !j.delta && j.bytesNow !== undefined) return Math.min(0.99, j.bytesNow / j.knownBytes);
	if (j.expectedFiles && j.filesNow !== undefined) return Math.min(0.99, j.filesNow / j.expectedFiles);
	return null;
}

function toast(body: string) {
	try {
		toaster?.toast?.({ title: 'Old Versions', body, duration: 8000 });
	} catch {
		/* no toaster in this Steam version */
	}
}

async function pollSize() {
	const job = jobs.find((j) => j.state === 'running');
	if (!job) return;
	try {
		let r = await backend.GetDownloadSize(job.appid, job.depot);
		if (typeof r === 'string') r = JSON.parse(r);
		job.bytesNow = Number(r?.bytes) || 0;
		job.filesNow = Number(r?.files) || 0;
		notify();
	} catch {
		/* try again next tick */
	}
}

function startNext() {
	if (jobs.some((j) => j.state === 'running')) return;
	// jobs are added at the front, so the oldest queued one is the last
	const next = [...jobs].reverse().find((j) => j.state === 'queued');
	if (!next) {
		stopListening?.();
		stopListening = null;
		if (poll) clearInterval(poll);
		poll = null;
		return;
	}
	next.state = 'running';
	next.started = Date.now();
	stopListening ??= onConsoleOutput((spew) => spew.split('\n').forEach((l) => l.trim() && onLine(l)));
	poll ??= setInterval(pollSize, 2000);
	execCommand(downloadCommand(next.appid, next.depot, next.manifest, next.delta));
	notify();
}

function onLine(line: string) {
	const job = jobs.find((j) => j.state === 'running');
	if (!job) return;

	const relevant = /depot|manifest|download/i.test(line);
	if (relevant) {
		job.lines.push(line.trim());
		if (job.lines.length > 30) job.lines.shift();
	}

	const size = line.match(/Downloading depot \d+ \((\d+) files?, ([\d.]+) (KB|MB|GB)\)/i);
	if (size) {
		job.expectedFiles = Number(size[1]);
		job.expectedBytes = Number(size[2]) * ({ KB: 1e3, MB: 1e6, GB: 1e9 } as any)[size[3].toUpperCase()];
	}

	const complete = line.match(/Depot download complete\s*:\s*"([^"]+)"/i);
	if (complete) {
		job.state = 'done';
		job.path = complete[1];
		backend.MarkDownload(job.appid, job.depot, job.manifest).catch(() => {});
		const left = jobs.filter((j) => j.state === 'queued').length;
		toast(t('toastDone', job.depot) + (left ? ' ' + t('toastMore', String(left)) : ''));
	} else if (/download failed|failed to download|depot download failed|invalid (depot|manifest)|not available/i.test(line)) {
		job.state = 'failed';
		toast(t('toastFailed', job.depot, line.trim()));
	}

	if (relevant || complete) notify();
	if (job.state !== 'running') startNext();
}

/** Adds downloads to the queue. They run one at a time in the order given. */
export function queueDownloads(appid: number, list: { depot: string; manifest: string; delta?: string; size?: string | number }[]) {
	for (const { depot, manifest, delta, size } of list) {
		const busy = jobs.find((j) => j.depot === depot && j.manifest === manifest && (j.state === 'running' || j.state === 'queued'));
		if (busy) continue;
		jobs.unshift({ appid, depot, manifest, delta: delta && delta !== manifest ? delta : undefined, knownBytes: Number(size) || undefined, state: 'queued', lines: [], started: 0 });
	}
	// forget the oldest finished jobs, never one that is still waiting or running
	while (jobs.length > 40) {
		let i = jobs.length - 1;
		while (i >= 0 && jobs[i].state !== 'done' && jobs[i].state !== 'failed') i--;
		if (i < 0) break;
		jobs.splice(i, 1);
	}
	notify();
	startNext();
}

export function cancelQueued(appid: number) {
	for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].appid === appid && jobs[i].state === 'queued') jobs.splice(i, 1);
	notify();
}
