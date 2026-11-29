// Highlights of a book: callouts in its card under «## Выделения», in the order of the book. The
// colour is the callout's metadata, the link opens the book at the place, then the words, and
// after an empty line your note:
//   > [!quote|жёлтый] [Глава 3 · 42%](obsidian://ars-reader?book=…&at=epubcfi…)
//   > Он вошёл в комнату и увидел, что свеча догорела.
//   >
//   > Почему свеча — третий раз за главу?
// Without the plugin the card reads as a list of quotes; change the colour word, the note or delete
// the callout in the card, and the book follows.

import { compare } from "../vendor/foliate-js/epubcfi.js";
import { parsePlaceUri, placeUri, plainLine } from "./bookmarks";

export const HIGHLIGHTS = "Выделения";

export const COLORS = [
	{ name: "жёлтый", css: "#e2b93b" },
	{ name: "зелёный", css: "#5fae6b" },
	{ name: "синий", css: "#4f8fd8" },
	{ name: "розовый", css: "#e07399" },
	{ name: "фиолетовый", css: "#9b72cf" },
] as const;

export type ColorName = (typeof COLORS)[number]["name"];
export const DEFAULT_COLOR: ColorName = "жёлтый";

export interface Highlight {
	/** The words' place in the book: a range. */
	cfi: string;
	color: ColorName;
	/** The words, as selected. */
	text: string;
	/** Your note; empty when there is none. */
	note: string;
	/** «Глава 3 · 42%», or what you renamed it to in the card. */
	label: string;
}

export function colorOf(name: string): ColorName {
	const n = name.trim().toLowerCase().replace(/ё/g, "е");
	return COLORS.find((c) => c.name.replace(/ё/g, "е") === n)?.name ?? DEFAULT_COLOR;
}

export function cssOf(name: ColorName): string {
	return COLORS.find((c) => c.name === name)?.css ?? COLORS[0].css;
}

const HEADING_RE = /^##[ \t]+Выделения[ \t]*#*[ \t]*$/i;
const BOOKMARKS_RE = /^##[ \t]+Закладки[ \t]*#*[ \t]*$/i;
const END_RE = /^#{1,2}[ \t]/;
const CALLOUT_RE = /^>[ \t]*\[!quote(?:\|([^\]]*))?\][+-]?[ \t]*(.*)$/i;
const LINK_RE = /\[([^\]]*)\]\((obsidian:\/\/ars-reader\?[^)\s]*)\)/;

/** Characters Markdown would take for its own at the start of a line or inside it. */
function escapeLine(line: string): string {
	return line
		.replace(/([\\`*_#^$<[\]=~|])/g, "\\$1")
		.replace(/^(\s*)([-+>])(?=\s)/, "$1\\$2")
		// «1. пункт» would start a list: the dot is escaped, as Markdown wants it
		.replace(/^(\s*)(\d+)([.)])(?=\s)/, "$1$2\\$3");
}

function unescapeLine(line: string): string {
	return line.replace(/\\([\\`*_#^$<[\]=~|\-+>.)])/g, "$1");
}

/** The words as quote lines: paragraphs become lines, no empty line inside (it parts the quote from the note). */
function quoteLines(text: string): string[] {
	return text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).map(escapeLine);
}

/** The callout of a highlight, line by line. */
export function highlightBlock(fingerprint: string, h: Highlight): string[] {
	const label = plainLine(h.label) || "Выделение";
	const out = [`> [!quote|${h.color}] [${label}](${placeUri(fingerprint, h.cfi)})`];
	for (const l of quoteLines(h.text)) out.push(`> ${l}`);
	const note = h.note.replace(/\r\n?/g, "\n").trim();
	if (note) {
		out.push(">");
		for (const l of note.split("\n")) out.push(l.trim() ? `> ${l.trimEnd()}` : ">");
	}
	return out;
}

interface Block {
	h: Highlight;
	/** Its first line and the line after its last. */
	from: number;
	to: number;
}

function section(lines: string[]): { from: number; to: number } | null {
	const from = lines.findIndex((l) => HEADING_RE.test(l));
	if (from < 0) return null;
	let to = from + 1;
	while (to < lines.length && !END_RE.test(lines[to])) to++;
	return { from, to };
}

function blocks(lines: string[], s: { from: number; to: number }): Block[] {
	const out: Block[] = [];
	for (let i = s.from + 1; i < s.to; i++) {
		const m = CALLOUT_RE.exec(lines[i]);
		if (!m) continue;
		const link = LINK_RE.exec(m[2]);
		const place = link ? parsePlaceUri(link[2]) : null;
		let j = i + 1;
		while (j < s.to && /^>/.test(lines[j])) j++;
		if (place) {
			const body = lines.slice(i + 1, j).map((l) => l.replace(/^>[ \t]?/, ""));
			const gap = body.findIndex((l) => !l.trim());
			const quote = (gap < 0 ? body : body.slice(0, gap)).map(unescapeLine).join("\n").trim();
			const note = gap < 0 ? "" : body.slice(gap + 1).join("\n").trim();
			out.push({ h: { cfi: place.at, color: colorOf(m[1] ?? ""), text: quote, note, label: link?.[1].trim() ?? "" }, from: i, to: j });
		}
		i = j - 1;
	}
	return out;
}

/** The highlights of a card's text, as written there. */
export function highlightsOf(body: string): Highlight[] {
	const lines = body.split("\n");
	const s = section(lines);
	return s ? blocks(lines, s).map((b) => b.h) : [];
}

const before = (a: string, b: string): boolean => {
	try {
		return compare(a, b) < 0;
	} catch {
		return false;
	}
};

const blank = (l: string) => l.trim() === "";
const finish = (lines: string[]) => lines.join("\n").replace(/\s*$/, "\n");

/** `insert` between the lines before `at` and from `at`, one empty line on each side that has text. */
function put(lines: string[], at: number, insert: string[]): string[] {
	const head = lines.slice(0, at);
	const tail = lines.slice(at);
	while (head.length && blank(head[head.length - 1])) head.pop();
	while (tail.length && blank(tail[0])) tail.shift();
	return [...head, ...(head.length ? [""] : []), ...insert, ...(tail.length ? ["", ...tail] : [])];
}

/**
 * The text with a new highlight, in the order of the book. A card without «## Выделения» gets the
 * section before its bookmarks, or at its end.
 */
export function withHighlight(body: string, fingerprint: string, h: Highlight): string {
	const lines = body.split("\n");
	const block = highlightBlock(fingerprint, h);
	const s = section(lines);
	if (!s) {
		const marks = lines.findIndex((l) => BOOKMARKS_RE.test(l));
		return finish(put(lines, marks < 0 ? lines.length : marks, [`## ${HIGHLIGHTS}`, "", ...block]));
	}
	const next = blocks(lines, s).find((b) => before(h.cfi, b.h.cfi));
	if (next) return finish([...lines.slice(0, next.from), ...block, "", ...lines.slice(next.from)]);
	// After the last line of the section that has something on it
	let at = s.to;
	while (at > s.from + 1 && blank(lines[at - 1])) at--;
	return finish(put(lines, at, block));
}

/** The text with the highlight at `cfi` changed: its colour or its note. */
export function withHighlightChanged(body: string, fingerprint: string, cfi: string, change: Partial<Pick<Highlight, "color" | "note">>): string {
	const lines = body.split("\n");
	const s = section(lines);
	const b = s ? blocks(lines, s).find((x) => x.h.cfi === cfi) : undefined;
	if (!b) return body;
	return finish([...lines.slice(0, b.from), ...highlightBlock(fingerprint, { ...b.h, ...change }), ...lines.slice(b.to)]);
}

/** The text without the highlights at these places; with none left, the heading goes too. */
export function withoutHighlights(body: string, places: ReadonlySet<string>): string {
	const lines = body.split("\n");
	const s = section(lines);
	if (!s) return body;
	const gone = blocks(lines, s).filter((b) => places.has(b.h.cfi));
	if (!gone.length) return body;
	const drop = new Set<number>();
	for (const b of gone) for (let i = b.from; i < b.to; i++) drop.add(i);
	const inner: string[] = [];
	for (let i = s.from + 1; i < s.to; i++) if (!drop.has(i)) inner.push(lines[i]);
	// Empty lines that met where a callout was become one
	const rest = inner.filter((l, i) => !blank(l) || (i > 0 && !blank(inner[i - 1])));
	while (rest.length && blank(rest[0])) rest.shift();
	while (rest.length && blank(rest[rest.length - 1])) rest.pop();
	const head = lines.slice(0, s.from);
	const tail = lines.slice(s.to);
	if (rest.length) return finish([...head, lines[s.from], "", ...rest, ...(tail.length ? ["", ...tail] : [])]);
	while (head.length && blank(head[head.length - 1])) head.pop();
	while (tail.length && blank(tail[0])) tail.shift();
	const out = [head, tail].filter((p) => p.length).map((p) => p.join("\n")).join("\n\n").replace(/\s+$/, "");
	return out ? `${out}\n` : "";
}

/** In the order of the book. */
export function sortHighlights(list: readonly Highlight[]): Highlight[] {
	return [...list].sort((a, b) => {
		try {
			return compare(a.cfi, b.cfi);
		} catch {
			return 0;
		}
	});
}
