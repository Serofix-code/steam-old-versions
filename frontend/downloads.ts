// Keeps track of download_depot runs started from the plugin by reading Steam's console output.

import { toaster } from 'millennium';
import { downloadCommand, execCommand, onConsoleOutput } from './steam';

export interface Job {
	appid: number;
	depot: string;
	manifest: string;
	state: 'running' | 'done' | 'failed';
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

function onLine(line: string) {
	const running = jobs.filter((j) => j.state === 'running');
	if (!running.length) return;

	const depotMatch = line.match(/depot[ _](\d+)/i);
	const job = (depotMatch && running.find((j) => j.depot === depotMatch[1])) || running[0];

	const relevant = /depot|manifest|download/i.test(line);
	if (relevant) {
		job.lines.push(line.trim());
		if (job.lines.length > 30) job.lines.shift();
	}

	const complete = line.match(/Depot download complete\s*:\s*"([^"]+)"/i);
	if (complete) {
		job.state = 'done';
		job.path = complete[1];
		toast('Old Versions', `Depot ${job.depot} finished downloading.`);
	} else if (/download failed|failed to download|depot download failed|invalid (depot|manifest)/i.test(line)) {
		job.state = 'failed';
		toast('Old Versions', `Depot ${job.depot} failed: ${line.trim()}`);
	}

	if (relevant || complete) notify();
	if (!jobs.some((j) => j.state === 'running')) {
		stopListening?.();
		stopListening = null;
	}
}

export function startDownload(appid: number, depot: string, manifest: string) {
	const existing = jobs.find((j) => j.depot === depot && j.manifest === manifest && j.state === 'running');
	if (existing) return;

	jobs.unshift({ appid, depot, manifest, state: 'running', lines: [], started: Date.now() });
	if (jobs.length > 20) jobs.pop();

	stopListening ??= onConsoleOutput((spew) => spew.split('\n').forEach((l) => l.trim() && onLine(l)));
	execCommand(downloadCommand(appid, depot, manifest));
	notify();
}
