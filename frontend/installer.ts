// Moves downloaded versions into the game folder and back, a little at a time.

import { toaster } from 'millennium';
import { t } from './i18n';

declare const backend: {
	InstallStart(appid: number, depots: string, label: string): Promise<any>;
	RestoreStart(appid: number, backup: string): Promise<any>;
	JobStep(id: number): Promise<any>;
};

export interface FileJob {
	appid: number;
	kind: 'install' | 'restore';
	label: string;
	done: boolean;
	error?: string;
	file?: string;
	filesDone: number;
	filesTotal: number;
}

let current: FileJob | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function subscribeFiles(cb: () => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}

export function getFileJob(): FileJob | null {
	return current;
}

export function errorText(code?: string, file?: string): string {
	if (!code) return '';
	const key = ('err_' + code) as any;
	const text = t(key, file ?? '');
	return text === key ? t('err_unknown', code) : text;
}

function toast(body: string) {
	try {
		toaster?.toast?.({ title: 'Old Versions', body, duration: 8000 });
	} catch {
		/* no toaster in this Steam version */
	}
}

const parse = (r: any) => (typeof r === 'string' ? JSON.parse(r) : r);

async function run(job: FileJob, first: Promise<any>): Promise<FileJob> {
	current = job;
	notify();
	try {
		let r = parse(await first);
		while (true) {
			job.filesDone = Number(r.files_done) || 0;
			job.filesTotal = Number(r.files_total) || job.filesTotal;
			if (r.error) {
				job.error = r.error;
				job.file = r.file;
			}
			notify();
			if (r.done) break;
			r = parse(await backend.JobStep(r.id));
		}
	} catch (e: any) {
		job.error = 'unknown';
		job.file = String(e?.message ?? e);
	}
	job.done = true;
	notify();
	if (job.error) toast(errorText(job.error, job.file));
	else toast(job.kind === 'install' ? t('toastInstalled', job.label) : t('toastRestored'));
	return job;
}

export function isBusy(): boolean {
	return !!current && !current.done;
}

export function installDownloads(appid: number, depots: string[], label: string): Promise<FileJob> {
	const job: FileJob = { appid, kind: 'install', label, done: false, filesDone: 0, filesTotal: 0 };
	return run(job, backend.InstallStart(appid, depots.join(','), label));
}

export function restoreBackup(appid: number, id: string, label: string): Promise<FileJob> {
	const job: FileJob = { appid, kind: 'restore', label, done: false, filesDone: 0, filesTotal: 0 };
	return run(job, backend.RestoreStart(appid, id));
}
