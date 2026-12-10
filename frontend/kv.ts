// Small parser for Valve's text KeyValues format, the format app_info_print uses.

export type KV = { [key: string]: KV | string };

function tokenize(text: string): string[] {
	const tokens: string[] = [];
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
			i++;
		} else if (c === '/' && text[i + 1] === '/') {
			while (i < text.length && text[i] !== '\n') i++;
		} else if (c === '{' || c === '}') {
			tokens.push(c);
			i++;
		} else if (c === '"') {
			let s = '';
			i++;
			while (i < text.length && text[i] !== '"') {
				if (text[i] === '\\' && i + 1 < text.length) {
					const n = text[i + 1];
					s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
					i += 2;
				} else {
					s += text[i++];
				}
			}
			i++;
			tokens.push('\u0000' + s); // marks a string token so "{" in a value isn't a brace
		} else {
			let s = '';
			while (i < text.length && !/[\s{}"]/.test(text[i])) s += text[i++];
			tokens.push('\u0000' + s);
		}
	}
	return tokens;
}

export function parseKV(text: string): KV {
	const tokens = tokenize(text);
	let pos = 0;

	const readBlock = (): KV => {
		const obj: KV = {};
		while (pos < tokens.length) {
			const t = tokens[pos++];
			if (t === '}') return obj;
			if (t === '{') continue; // stray brace, skip it
			const key = t.slice(1);
			const next = tokens[pos];
			if (next === '{') {
				pos++;
				obj[key] = readBlock();
			} else if (next !== undefined && next !== '}') {
				pos++;
				obj[key] = next.slice(1);
			}
		}
		return obj;
	};

	return readBlock();
}

/** Returns the text from `"<appid>"` up to its matching closing brace, or null if it isn't complete yet. */
export function extractAppBlock(text: string, appid: number): string | null {
	const re = new RegExp(`"${appid}"\\s*\\{`);
	const m = re.exec(text);
	if (!m) return null;
	let depth = 0;
	let inString = false;
	for (let i = m.index + m[0].length - 1; i < text.length; i++) {
		const c = text[i];
		if (c === '"' && text[i - 1] !== '\\') inString = !inString;
		if (inString) continue;
		if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return text.slice(m.index, i + 1);
		}
	}
	return null;
}
