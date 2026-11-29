// Collections live only in the cards: «Коллекции» names them. A collection is the books that name
// it — there is no list of its own that two devices could both rewrite. So a collection is never
// empty: the last book taken out of it takes it away.

/** A name as written: spaces collapsed, ends trimmed. */
export function cleanName(s: string): string {
	return s.replace(/\s+/g, " ").trim();
}

const fold = (s: string) => cleanName(s).toLocaleLowerCase("ru").replace(/ё/g, "е");

/** One collection whatever the case: «алхимия» is «Алхимия». */
export function sameName(a: string, b: string): boolean {
	return fold(a) === fold(b);
}

export function hasName(list: readonly string[], name: string): boolean {
	return list.some((n) => sameName(n, name));
}

/** The name as the library already writes it, else the new one, cleaned. */
export function canonical(name: string, all: readonly string[]): string {
	const clean = cleanName(name);
	return all.find((n) => sameName(n, clean)) ?? clean;
}

/** A card's list with the collection in it or out of it; the others keep their order. */
export function toggled(list: readonly string[], name: string, on: boolean): string[] {
	if (!on) return list.filter((n) => !sameName(n, name));
	return hasName(list, name) ? [...list] : [...list, cleanName(name)];
}

/** A card's list with one collection renamed. A card already in the new one keeps it once. */
export function renamed(list: readonly string[], from: string, to: string): string[] {
	const out: string[] = [];
	for (const n of list) {
		const next = sameName(n, from) ? cleanName(to) : n;
		if (!hasName(out, next)) out.push(next);
	}
	return out;
}

/** Names cleaned, empty ones and repeats dropped. */
export function tidy(list: readonly string[]): string[] {
	const out: string[] = [];
	for (const n of list) {
		const c = cleanName(n);
		if (c && !hasName(out, c)) out.push(c);
	}
	return out;
}
