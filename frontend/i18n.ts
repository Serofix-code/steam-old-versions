// UI text in Steam's language. Missing strings fall back to English.

import english, { Strings } from './locales/english';
import french from './locales/french';
import japanese from './locales/japanese';
import spanish from './locales/spanish';

type Key = keyof Strings;

const tables: { [lang: string]: Partial<Strings> } = { english, french, japanese, spanish, latam: spanish };
const dateLocales: { [lang: string]: string } = { english: 'en', french: 'fr', japanese: 'ja', spanish: 'es', latam: 'es-419' };

let language = 'english';

/** Asks Steam for its UI language. Call once at start. */
export async function initLanguage() {
	try {
		const l = await (window as any).SteamClient?.Settings?.GetCurrentLanguage?.();
		if (typeof l === 'string' && tables[l]) language = l;
	} catch {
		/* stay on English */
	}
}

export function t(key: Key, ...args: string[]): string {
	const text = tables[language]?.[key] ?? english[key] ?? key;
	return text.replace(/\{(\d+)\}/g, (m, i) => args[Number(i)] ?? m);
}

export function dateLocale(): string | undefined {
	return dateLocales[language];
}
