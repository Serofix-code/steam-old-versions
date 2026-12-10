// Runs download_depot commands one after another and follows them through Steam's console output.

import { toaster } from 'millennium';
import { downloadCommand, execCommand, onConsoleOutput } from './steam';

export interface Job {
	appid: number;
	depot: string;
	manifest: string;
	state: 'queued' | 'running' | 'done' | 'failed';
	lines: string[];
	path?: string;
	started: number;
}

const jobs: Job[] = [];
const listeners = new Set<() => void>();
let stopListening: (() => void) | null = null;

const notify = () => listeners.forEach((l) => l());

export function subscribe(cb: () => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}

export function getJobs(): Job[] {
	return jobs;
}

function toast(title: string, body: string) {
	try {
		toaster?.toast?.({ title, body, duration: 8000 });
	} catch {
		/* no toaster in this Steam version */
	}
}

function startNext() {
	if (jobs.some((j) => j.state === 'running')) return;
	// jobs are added at the front, so the oldest queued one is the last
	const next = [...jobs].reverse().find((j) => j.state === 'queued');
	if (!next) {
		stopListening?.();
		stopListening = null;
		return;
	}
	next.state = 'running';
	next.started = Date.now();
	stopListening ??= onConsoleOutput((spew) => spew.split('\n').forEach((l) => l.trim() && onLine(l)));
	execCommand(downloadCommand(next.appid, next.depot, next.manifest));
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

	const complete = line.match(/Depot download complete\s*:\s*"([^"]+)"/i);
	if (complete) {
		job.state = 'done';
		job.path = complete[1];
		const left = jobs.filter((j) => j.state === 'queued').length;
		toast('Old Versions', `Depot ${job.depot} finished downloading.` + (left ? ` ${left} more to go.` : ''));
	} else if (/download failed|failed to download|depot download failed|invalid (depot|manifest)|not available/i.test(line)) {
		job.state = 'failed';
		toast('Old Versions', `Depot ${job.depot} failed: ${line.trim()}`);
	}

	if (relevant || complete) notify();
	if (job.state !== 'running') startNext();
}

/** Adds downloads to the queue. They run one at a time in the order given. */
export function queueDownloads(appid: number, list: { depot: string; manifest: string }[]) {
	for (const { depot, manifest } of list) {
		const busy = jobs.find((j) => j.depot === depot && j.manifest === manifest && (j.state === 'running' || j.state === 'queued'));
		if (busy) continue;
		jobs.unshift({ appid, depot, manifest, state: 'queued', lines: [], started: 0 });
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

export function startDownload(appid: number, depot: string, manifest: string) {
	queueDownloads(appid, [{ depot, manifest }]);
}

export function cancelQueued(appid: number) {
	for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].appid === appid && jobs[i].state === 'queued') jobs.splice(i, 1);
	notify();
}
