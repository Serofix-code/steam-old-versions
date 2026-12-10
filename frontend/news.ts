// Names versions after the game's patch announcements, from Steam's public news API.

declare const backend: { GetNews(appid: number): Promise<any> };

export interface Patch {
	/** Short name like "Patch 2.31", or the post title if it has no version number. */
	name: string;
	title: string;
	date: number;
	url: string;
}

const NOT_A_RELEASE = /coming|revealed|redstream|development|tune in|insight|teaser|roadmap|sneak peek|preview|trailer/i;
export const VERSION = /\b(patch|update|hotfix)\s*\(?\s*v?(\d+(?:\.\d+)+)/i;

export function shortName(title: string): string {
	const m = title.match(VERSION);
	if (m) return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + ' ' + m[2];
	const t = title.trim();
	return t.length > 34 ? t.slice(0, 32).trimEnd() + '…' : t;
}

export function pickPatches(items: { title?: string; date?: number; url?: string; tags?: string[] }[]): Patch[] {
	const found: Patch[] = [];
	for (const n of [...items].sort((a, b) => Number(a.date) - Number(b.date))) {
		const title = String(n.title ?? '');
		if (!title || !n.date || NOT_A_RELEASE.test(title)) continue;
		const tagged = Array.isArray(n.tags) && n.tags.includes('patchnotes');
		const looksLikePatch = /\b(patch|hotfix|update)\b/i.test(title) && /\d+\.\d+/.test(title);
		if (!tagged && !looksLikePatch) continue;
		let name = shortName(title);
		// "Hotfix available" says nothing, name it after the patch it fixes
		const before = [...found].reverse().find((p) => VERSION.test(p.name));
		if (!VERSION.test(title) && /hotfix/i.test(title) && before) name = before.name + ' hotfix';
		// a patch often has several posts, keep the first one
		if (found.some((p) => p.name === name && Number(n.date) - p.date < 7 * 86400)) continue;
		found.push({ name, title, date: Number(n.date), url: String(n.url ?? '') });
	}
	return found.reverse();
}

const cache = new Map<number, Promise<Patch[]>>();

export function loadPatches(appid: number): Promise<Patch[]> {
	let p = cache.get(appid);
	if (!p) {
		p = (async () => {
			try {
				let r = await backend.GetNews(appid);
				if (typeof r === 'string') r = JSON.parse(r);
				return Array.isArray(r?.items) ? pickPatches(r.items) : [];
			} catch {
				return [];
			}
		})();
		cache.set(appid, p);
		// try again next time if it failed or the game has no patch posts
		p.then((list) => list.length || cache.delete(appid));
	}
	return p;
}

/** The newest patch posted before a version's date, give or take two days. */
export function patchFor(patches: Patch[], date?: number): Patch | undefined {
	if (!date) return undefined;
	return patches.find((p) => p.date <= date + 2 * 86400);
}
