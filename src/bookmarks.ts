// Bookmarks of a book: lines in its card under «## Закладки», readable without the plugin. Each is a
// link that opens the book at its place, then the first words of the page:
//   - [Глава 3. Тайна · 42%](obsidian://ars-reader?book=…&at=epubcfi…) «Он вошёл в комнату и…»
// The link names the book by the fingerprint of its file, so it works from any note and after the
// files are renamed. Delete the line and the bookmark is gone; rename the link and so is the bookmark.

import { collapse, compare, isCFI } from "../vendor/foliate-js/epubcfi.js";

export const BOOKMARKS = "Закладки";
/** obsidian://ars-reader?… */
export const PLACE_ACTION = "ars-reader";

export interface Bookmark {
	/** Where the page starts. */
	cfi: string;
	/** Chapter and percent (or page), or the name you gave it in the card. */
	label: string;
	/** The first words of the page. */
	excerpt: string;
}

const HEADING_RE = /^##[ \t]+Закладки[ \t]*#*[ \t]*$/i;
/** The section ends at the next heading of the first or second level. */
const END_RE = /^#{1,2}[ \t]/;
const LINK_RE = /\[([^\]]*)\]\((obsidian:\/\/ars-reader\?[^)\s]*)\)/;
const ITEM_RE = /^([ \t]*)[-*+][ \t]/;

/** Percent-encoding that leaves Markdown no bracket to stumble on. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The address that opens the book at the place. */
export function placeUri(fingerprint: string, cfi: string): string {
	return `obsidian://${PLACE_ACTION}?book=${enc(fingerprint)}&at=${enc(cfi)}`;
}

/** The book (its fingerprint) and the place of an `obsidian://ars-reader?…` address. */
export function parsePlaceUri(uri: string): { book: string; at: string } | null {
	const m = /^obsidian:\/\/ars-reader\?(.*)$/.exec(uri.trim());
	if (!m) return null;
	const params = new URLSearchParams(m[1]);
	const at = params.get("at") ?? "";
	return isCFI.test(at) ? { book: params.get("book") ?? "", at } : null;
}

/** One line of text that Markdown leaves alone: no link brackets, no tags, emphasis or maths. */
export function plainLine(s: string): string {
	return s
		.replace(/\s+/g, " ")
		.replace(/\[/g, "(")
		.replace(/\]/g, ")")
		.replace(/[*_`~$<>#^\\|]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** The first words of a page: up to `max` letters, cut at a word. */
export function excerptOf(text: string, max = 80): string {
	const t = plainLine(text);
	if (t.length <= max) return t;
	const cut = t.slice(0, max + 1);
	const space = cut.lastIndexOf(" ");
	const head = space > max / 2 ? cut.slice(0, space) : cut.slice(0, max);
	return `${head.replace(/[\s,.;:!?—–…-]+$/, "")}…`;
}

/** «Глава 3 · 42%», or with a page of a PDF or comic: «Глава 3 · стр. 12». */
export function bookmarkLabel(chapter: string, place: string): string {
	return [plainLine(chapter), place].filter(Boolean).join(" · ");
}

export function bookmarkLine(fingerprint: string, b: Bookmark): string {
	const label = plainLine(b.label) || "Закладка";
	const excerpt = plainLine(b.excerpt);
	return `- [${label}](${placeUri(fingerprint, b.cfi)})${excerpt ? ` «${excerpt}»` : ""}`;
}

/** The heading «## Закладки» and the line after the section. */
function section(lines: string[]): { from: number; to: number } | null {
	const from = lines.findIndex((l) => HEADING_RE.test(l));
	if (from < 0) return null;
	let to = from + 1;
	while (to < lines.length && !END_RE.test(lines[to])) to++;
	return { from, to };
}

function parseLine(line: string): Bookmark | null {
	if (!ITEM_RE.test(line)) return null;
	const m = LINK_RE.exec(line);
	if (!m) return null;
	const place = parsePlaceUri(m[2]);
	if (!place) return null;
	const rest = line.slice(m.index + m[0].length).trim();
	const excerpt = /^«(.*)»$/.exec(rest)?.[1] ?? rest;
	return { cfi: place.at, label: m[1].trim(), excerpt: excerpt.trim() };
}

/** The bookmarks of a card's text, in the order they are written. */
export function bookmarksOf(body: string): Bookmark[] {
	const lines = body.split("\n");
	const s = section(lines);
	if (!s) return [];
	const out: Bookmark[] = [];
	for (let i = s.from + 1; i < s.to; i++) {
		const b = parseLine(lines[i]);
		if (b) out.push(b);
	}
	return out;
}

/** The text with a bookmark at the end of «## Закладки»; a card without one gets it at its end. */
export function withBookmark(body: string, line: string): string {
	const lines = body.split("\n");
	const s = section(lines);
	if (!s) {
		const text = body.replace(/\s+$/, "");
		return `${text ? `${text}\n\n` : ""}## ${BOOKMARKS}\n\n${line}\n`;
	}
	// After the last line of the section that has something on it
	let at = s.to;
	while (at > s.from + 1 && lines[at - 1].trim() === "") at--;
	const insert = at === s.from + 1 ? ["", line] : [line];
	if (at < lines.length && lines[at].trim() !== "") insert.push("");
	lines.splice(at, 0, ...insert);
	return lines.join("\n").replace(/\s*$/, "\n");
}

/**
 * The text without the bookmarks at these places (and what you wrote under them, indented). With
 * none left, the heading goes too, unless you wrote something else there.
 */
export function withoutBookmarks(body: string, places: ReadonlySet<string>): string {
	const lines = body.split("\n");
	const s = section(lines);
	if (!s) return body;
	const keep: string[] = [];
	let removed = false;
	for (let i = s.from + 1; i < s.to; i++) {
		const b = parseLine(lines[i]);
		if (!b || !places.has(b.cfi)) {
			keep.push(lines[i]);
			continue;
		}
		removed = true;
		// Lines under the bookmark, indented deeper, belong to it
		const depth = ITEM_RE.exec(lines[i])?.[1].length ?? 0;
		while (i + 1 < s.to && lines[i + 1].trim() !== "" && (/^[ \t]*/.exec(lines[i + 1])?.[0].length ?? 0) > depth) i++;
	}
	if (!removed) return body;
	const before = lines.slice(0, s.from);
	const after = lines.slice(s.to);
	if (keep.some((l) => l.trim() !== "")) return [...before, lines[s.from], ...squeeze(keep), ...after].join("\n");
	while (before.length && before[before.length - 1].trim() === "") before.pop();
	while (after.length && after[0].trim() === "") after.shift();
	const out = [before, after].filter((p) => p.length).map((p) => p.join("\n")).join("\n\n").replace(/\s+$/, "");
	return out ? `${out}\n` : "";
}

/** Two empty lines in a row, where a bookmark was taken out between them, become one. */
function squeeze(lines: string[]): string[] {
	const out: string[] = [];
	for (const l of lines) {
		if (l.trim() === "" && out.length && out[out.length - 1].trim() === "") continue;
		out.push(l);
	}
	return out;
}

/** In the order of the book. A place that cannot be read goes last. */
export function sortBookmarks(list: readonly Bookmark[]): Bookmark[] {
	const safe = (a: string, b: string) => {
		try {
			return compare(a, b);
		} catch {
			return 0;
		}
	};
	return [...list].sort((a, b) => safe(a.cfi, b.cfi));
}

/** The page from `start` to `end` has the bookmark. A page of a PDF or comic is one place: start is end. */
export function onPage(cfi: string, start: string, end: string): boolean {
	try {
		const s = compare(cfi, start);
		if (s < 0) return false;
		const e = compare(cfi, end);
		return e < 0 || (e === 0 && s === 0);
	} catch {
		return false;
	}
}

/** Where a page starts and ends, from the place foliate reports (a range on a page of text). */
export function pageBounds(cfi: string): { start: string; end: string } | null {
	try {
		return { start: collapse(cfi), end: collapse(cfi, true) };
	} catch {
		return null;
	}
}
