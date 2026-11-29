// Under «Автор» of the book form: authors already in the library, so one person keeps one name.
// While you type, the known authors whose name starts like what you typed; for a name that came
// from the file, the known author it most likely is («Л. Н. Толстой» for «Лев Толстой»).

import { authorKey, likelySame } from "./authors";

export interface AuthorChoice {
	/** How the library writes the author: the name of the author's card. */
	name: string;
	/** Other spellings: «aliases» of the card. */
	aliases: string[];
}

/** One author in the field: where it starts and ends, and the name as typed. */
export interface Segment {
	start: number;
	end: number;
	text: string;
}

const fold = (s: string) => s.toLocaleLowerCase("ru").replace(/ё/g, "е");
const words = (s: string) => fold(s).replace(/\./g, " ").split(/\s+/).filter(Boolean);
const spellings = (c: AuthorChoice) => [c.name, ...c.aliases];

/** The authors of the field, through a comma or a semicolon; the empty ones too, for the caret. */
export function authorSegments(value: string): Segment[] {
	const out: Segment[] = [];
	let from = 0;
	for (let i = 0; i <= value.length; i++) {
		if (i < value.length && value[i] !== "," && value[i] !== ";") continue;
		const raw = value.slice(from, i);
		const lead = raw.length - raw.trimStart().length;
		const text = raw.trim();
		out.push({ start: from + lead, end: from + lead + text.length, text });
		from = i + 1;
	}
	return out;
}

/** The author the caret is in. */
export function segmentAt(value: string, caret: number): Segment {
	const all = authorSegments(value);
	let from = 0;
	for (const s of all) {
		// The segment runs to its comma, the spaces around it included
		const next = value.slice(s.end).search(/[,;]/);
		const to = next < 0 ? value.length : s.end + next;
		if (caret >= from && caret <= to) return s;
		from = to + 1;
	}
	return all[all.length - 1];
}

/** The field with one author replaced; the authors through «, ». The caret goes after the name. */
export function replaceSegment(value: string, seg: Segment, name: string): { value: string; caret: number } {
	const parts: string[] = [];
	let caret = 0;
	for (const s of authorSegments(value)) {
		const it = s.start === seg.start && s.end === seg.end;
		const text = it ? name : s.text;
		if (!text) continue;
		parts.push(text);
		if (it) caret = parts.join(", ").length;
	}
	return { value: parts.join(", "), caret };
}

/** Already in the field: this author is not offered again. */
function isTaken(c: AuthorChoice, taken: readonly string[]): boolean {
	const keys = new Set(spellings(c).map(authorKey));
	return taken.some((t) => keys.has(authorKey(t)));
}

/**
 * Known authors for what is typed: each word of it begins a word of the name or of another
 * spelling, in any order. «толс» and «лев т» find «Лев Толстой». Not when the name is typed in full.
 */
export function suggestAuthors(typed: string, known: readonly AuthorChoice[], taken: readonly string[] = [], max = 5): AuthorChoice[] {
	const q = words(typed);
	if (q.join("").length < 2) return [];
	const hits: { c: AuthorChoice; rank: number }[] = [];
	for (const c of known) {
		if (fold(c.name).replace(/\s+/g, " ").trim() === fold(typed).replace(/\s+/g, " ").trim()) continue;
		if (isTaken(c, taken)) continue;
		let rank = -1;
		spellings(c).forEach((s, i) => {
			const w = words(s);
			if (!q.every((x) => w.some((y) => y.startsWith(x)))) return;
			// The name itself before another spelling; a surname that begins like it before the rest
			const r = (i === 0 ? 0 : 2) + (w[w.length - 1]?.startsWith(q[0]) || w[0]?.startsWith(q[0]) ? 0 : 1);
			if (rank < 0 || r < rank) rank = r;
		});
		if (rank >= 0) hits.push({ c, rank });
	}
	return hits
		.sort((a, b) => a.rank - b.rank || a.c.name.localeCompare(b.c.name, "ru"))
		.slice(0, max)
		.map((h) => h.c);
}

/**
 * Known authors a name most likely is, written another way: one surname, the first name's letter
 * the same. None when the name is known already as it is written.
 */
export function sameAuthors(name: string, known: readonly AuthorChoice[], taken: readonly string[] = [], max = 3): AuthorChoice[] {
	const key = authorKey(name);
	if (!key) return [];
	if (known.some((c) => spellings(c).some((s) => authorKey(s) === key))) return [];
	return known
		.filter((c) => !isTaken(c, taken) && spellings(c).some((s) => likelySame(name, s)))
		.sort((a, b) => a.name.localeCompare(b.name, "ru"))
		.slice(0, max);
}
