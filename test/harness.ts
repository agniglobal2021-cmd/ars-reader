// Browser test page: drives the same ReaderCore the plugin uses, without Obsidian.
import type { Progress } from "../vendor/foliate-js/view.js";
import { readLook } from "../src/book-css";
import { onPage, pageBounds } from "../src/bookmarks";
import { bookChapters, chapterIndex, chapterOf } from "../src/chapters";
import { readBook } from "../src/book-file";
import { bookData } from "../src/book-meta";
import { prepareCover } from "../src/cover";
import { buildOutline, chapters as outlineChapters } from "../src/outline/doc";
import { usePdfJs } from "../src/pdf";
import { ReaderCore } from "../src/reader-core";
import { DEFAULT_SETTINGS, type ReaderSettings, type Theme } from "../src/settings";

type ThemeName = Exclude<Theme, "auto">;

interface Reloc {
	fraction: number;
	cfi: string;
	label?: string;
	sectionLeft?: number;
	current?: number;
	section?: number;
}

const state = {
	core: null as ReaderCore | null,
	relocations: [] as Reloc[],
	chrome: 0,
	links: [] as string[],
	notes: [] as { label: string; text: string; html: string; href: string }[],
	selections: [] as ({ cfi: string; text: string } | null)[],
	tapped: [] as string[],
	settings: { ...DEFAULT_SETTINGS } as ReaderSettings,
	theme: "light" as ThemeName,
};

const host = () => document.getElementById("host") as HTMLElement;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The page loads PDF.js as a module next to this script
usePdfJs(async () => {
	const w = window as unknown as { pdfjsLib?: unknown };
	for (let i = 0; i < 400 && !w.pdfjsLib; i++) await sleep(25);
	return w.pdfjsLib;
}, {
	cMapUrl: `${location.origin}/pdfjs/cmaps/`,
	cMapPacked: true,
	standardFontDataUrl: `${location.origin}/pdfjs/standard_fonts/`,
});

async function settle(ms = 350): Promise<void> {
	await sleep(ms);
	await new Promise((r) => requestAnimationFrame(() => r(null)));
}

function flatten(items: { label: string; href: string; subitems?: unknown[] }[] = [], depth = 0): string[] {
	return items.flatMap((i) => [`${"  ".repeat(depth)}${i.label}`, ...flatten((i.subitems ?? []) as never, depth + 1)]);
}

function summary() {
	const core = state.core;
	if (!core) return null;
	const contents = core.view.renderer.getContents();
	const doc = contents[0]?.doc;
	return {
		title: core.book.metadata?.title,
		author: core.book.metadata?.author,
		toc: flatten(core.book.toc as never),
		fixed: core.isFixedLayout,
		columns: core.columns,
		sections: core.book.sections.length,
		index: contents[0]?.index,
		last: state.relocations.at(-1) ?? null,
		relocations: state.relocations.length,
		chrome: state.chrome,
		links: state.links,
		text: doc?.body?.textContent?.replace(/\s+/g, " ").trim().slice(0, 120) ?? "",
	};
}

async function open(url: string, name: string, patch: Partial<ReaderSettings> = {}, location: string | null = null, theme: ThemeName = "light") {
	state.core?.destroy();
	state.relocations = [];
	state.chrome = 0;
	state.links = [];
	state.notes = [];
	state.selections = [];
	state.tapped = [];
	state.settings = { ...DEFAULT_SETTINGS, ...patch };
	state.theme = theme;
	const data = await (await fetch(url)).arrayBuffer();
	state.core = await ReaderCore.open(host(), {
		file: new File([data], name),
		settings: state.settings,
		theme,
		look: readLook(host()),
		location,
		onRelocate: (p: Progress) => state.relocations.push({
			fraction: p.fraction,
			cfi: p.cfi,
			label: p.tocItem?.label?.trim(),
			sectionLeft: p.time?.section,
			current: p.location?.current,
			section: p.section?.current,
		}),
		onToggleChrome: () => state.chrome++,
		onExternalLink: (href) => state.links.push(href),
		onFootnote: (n) => {
			const box = document.createElement("div");
			box.append(n.body);
			state.notes.push({ label: n.label, text: n.text, html: box.innerHTML, href: n.href });
		},
		onSelection: (s) => state.selections.push(s),
		onHighlight: (cfi) => state.tapped.push(cfi),
	});
	await settle(600);
	return summary();
}

async function step(kind: "next" | "prev" | "left" | "right", times = 1) {
	const core = state.core!;
	for (let i = 0; i < times; i++) {
		await (kind === "next" ? core.next() : kind === "prev" ? core.prev() : kind === "left" ? core.goLeft() : core.goRight());
		await settle(250);
	}
	return summary();
}

/** Jumps the way the table of contents does: by the href of the item with this label. */
async function goTo(label: string) {
	const find = (items: { label: string; href: string; subitems?: unknown[] }[] = []): string | null => {
		for (const i of items) {
			if (i.label.trim() === label) return i.href;
			const sub = find((i.subitems ?? []) as never);
			if (sub) return sub;
		}
		return null;
	};
	const href = find(state.core!.book.toc as never);
	if (!href) throw new Error(`no toc item ${label}`);
	await state.core!.goTo(href);
	await settle(500);
	return summary();
}

async function update(patch: Partial<ReaderSettings>, theme?: ThemeName) {
	state.settings = { ...state.settings, ...patch };
	if (theme) state.theme = theme;
	state.core!.update(state.settings, state.theme, readLook(host()));
	await settle(500);
	return summary();
}

function doc(): Document | undefined {
	return state.core?.view.renderer.getContents()[0]?.doc;
}

function docInfo() {
	const d = doc();
	if (!d) return null;
	const css = getComputedStyle(d.documentElement);
	const p = d.querySelector("p");
	return {
		bg: css.backgroundColor,
		color: css.color,
		fontSize: css.fontSize,
		lineHeight: p ? getComputedStyle(p).lineHeight : "",
		textAlign: p ? getComputedStyle(p).textAlign : "",
		textIndent: p ? getComputedStyle(p).textIndent : "",
		inlineStyles: d.querySelectorAll("style").length,
		linkedStyles: d.querySelectorAll("link[rel~=stylesheet]").length,
		scripts: d.querySelectorAll("script").length,
		handlers: Array.from(d.querySelectorAll("*")).filter((el) => Array.from(el.attributes).some((a) => a.name.startsWith("on"))).length,
		csp: d.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? null,
		jsHref: d.getElementById("jslink")?.getAttribute("href") ?? null,
		fb2Href: d.getElementById("fb2-evil")?.getAttribute("href") ?? d.querySelector("a[href^='javascript']")?.getAttribute("href") ?? null,
		iframes: d.querySelectorAll("iframe, object, embed").length,
		evilText: d.getElementById("evil-text")?.textContent ?? null,
	};
}

/** The PDF frames on screen: canvas size, text spans, policy, shown or hidden. */
function pdfInfo() {
	const contents = state.core?.view.renderer.getContents() ?? [];
	return contents.map(({ doc }) => {
		const frame = doc?.defaultView?.frameElement as HTMLElement | null;
		const box = frame?.getBoundingClientRect();
		// Near the right edge, in the coloured band across the top: the page, not the empty frame
		const root = doc?.documentElement;
		const hit = root ? doc.elementFromPoint(root.clientWidth * 0.95, root.clientHeight * 0.04) : null;
		return {
			canvas: doc?.querySelector("canvas")?.width ?? 0,
			whole: !!hit && hit !== root && hit !== doc?.body,
			spans: doc?.querySelectorAll(".textLayer span").length ?? 0,
			csp: !!doc?.querySelector('meta[http-equiv="Content-Security-Policy"]'),
			visible: !!box && box.width > 0 && getComputedStyle(frame!.parentElement!).display !== "none",
		};
	});
}

/** A page is being turned by its corner right now. */
function turning(): boolean {
	return !!state.core?.view.renderer.hasAttribute("turning");
}

function tint(): string | null {
	return state.core?.view.getAttribute("data-tint") ?? null;
}

function pwned(): string[] {
	return Object.keys(window).filter((k) => k.startsWith("__pwned"));
}

/** Clicks an element inside the book page the way a reader would. */
async function clickInBook(selector: string) {
	const el = doc()?.querySelector(selector) as HTMLElement | null;
	if (!el) return false;
	el.click();
	await settle(400);
	return true;
}

async function submitForm() {
	const btn = doc()?.getElementById("formbtn") as HTMLButtonElement | null;
	btn?.click();
	await settle(400);
}

/** Independent check that a CSP <meta> stops scripts in a blob iframe like the reader's. */
async function cspProbe() {
	const make = async (withCsp: boolean, flag: string) => {
		const meta = withCsp ? `<meta http-equiv="Content-Security-Policy" content="script-src 'none'"/>` : "";
		const xml = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head>${meta}</head><body><p>probe</p><script>parent.${flag} = 1</script></body></html>`;
		const url = URL.createObjectURL(new Blob([xml], { type: "application/xhtml+xml" }));
		const frame = document.createElement("iframe");
		frame.setAttribute("sandbox", "allow-same-origin allow-scripts");
		frame.style.display = "none";
		document.body.append(frame);
		await new Promise((r) => { frame.onload = r; frame.src = url; });
		await sleep(100);
		frame.remove();
		return (window as unknown as Record<string, unknown>)[flag] === 1;
	};
	return { withPolicyRan: await make(true, "__probe_csp"), withoutPolicyRan: await make(false, "__probe_plain") };
}

/** What the outline needs from the book: top-level chapters, where we are, where each chapter starts. */
function chapters() {
	const core = state.core!;
	const ch = bookChapters(core, bookData(core.book.metadata, "").title);
	const map = chapterIndex(ch);
	const fractions = core.view.getSectionFractions();
	const item = core.progress?.tocItem;
	const labels = ch.map((c) => c.label);
	return {
		labels,
		current: chapterOf(map, item),
		sameObject: item ? map.has(item) : null,
		starts: ch.map((c) => {
			const r = core.view.resolveNavigation(c.href);
			return r && typeof r.index === "number" ? fractions[r.index] ?? null : null;
		}),
		headingsFound: outlineChapters(buildOutline(labels), labels).at.every((x) => x !== null),
	};
}

/** «Добавить книгу» reads a file without showing it: its data and its cover, made small. */
async function bookFile(url: string, name: string) {
	const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
	const { data, cover } = await readBook(bytes, name);
	const img = cover ? await prepareCover(cover) : null;
	const bmp = img ? await createImageBitmap(new Blob([img.data])) : null;
	return { data, cover: cover ? { type: cover.type, size: cover.size } : null, prepared: img && bmp ? { ext: img.ext, width: bmp.width, height: bmp.height } : null };
}

async function unreadable(name: string) {
	try {
		await readBook(new TextEncoder().encode("просто текст"), name);
		return "read";
	} catch (e) {
		return e instanceof Error ? `${e.constructor.name}: ${e.message}` : String(e);
	}
}

/** Covers of different kinds through the same path as a picture chosen in the form. */
async function covers() {
	const draw = async (w: number, h: number, type: string, alpha = false) => {
		const c = document.createElement("canvas");
		c.width = w;
		c.height = h;
		const ctx = c.getContext("2d")!;
		if (!alpha) {
			ctx.fillStyle = "#3a6";
			ctx.fillRect(0, 0, w, h);
		}
		return new Promise<Blob>((r) => c.toBlob((b) => r(b!), type, 0.9));
	};
	const size = async (data: ArrayBuffer) => {
		const b = await createImageBitmap(new Blob([data]));
		return [b.width, b.height];
	};
	const big = await prepareCover(await draw(2000, 3000, "image/png"));
	const smallJpeg = await draw(400, 600, "image/jpeg");
	const small = await prepareCover(smallJpeg);
	const clear = await prepareCover(await draw(300, 300, "image/png", true));
	let clearPixel: number[] = [];
	if (clear) {
		const b = await createImageBitmap(new Blob([clear.data]));
		const c = document.createElement("canvas");
		c.width = b.width;
		c.height = b.height;
		const ctx = c.getContext("2d")!;
		ctx.drawImage(b, 0, 0);
		clearPixel = Array.from(ctx.getImageData(5, 5, 1, 1).data);
	}
	const svg = await prepareCover(new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#a33"/></svg>`], { type: "image/svg+xml" }));
	const junk = await prepareCover(new Blob(["не картинка"], { type: "text/plain" }));
	return {
		big: big && { ext: big.ext, size: await size(big.data) },
		small: small && { ext: small.ext, same: small.data.byteLength === smallJpeg.size },
		clearPixel,
		svg: svg && { ext: svg.ext },
		junk,
	};
}

/** The zoom of a PDF or comic page and where the zoomed page is scrolled to. */
function zoom() {
	const r = state.core?.view.renderer as unknown as {
		pinch?: number; scrollLeft: number; scrollTop: number; scrollWidth: number; scrollHeight: number;
		clientWidth: number; clientHeight: number; hasAttribute(n: string): boolean;
	} | undefined;
	if (!r) return null;
	return {
		pinch: r.pinch ?? 1,
		left: Math.round(r.scrollLeft),
		top: Math.round(r.scrollTop),
		maxLeft: r.scrollWidth - r.clientWidth,
		maxTop: r.scrollHeight - r.clientHeight,
		zoomed: r.hasAttribute("zoomed"),
	};
}

/** Scrolls a zoomed page (as the test needs it: to an edge). */
function scrollZoomed(left: number, top: number) {
	const r = state.core?.view.renderer as unknown as { scrollLeft: number; scrollTop: number } | undefined;
	if (r) {
		r.scrollLeft = left;
		r.scrollTop = top;
	}
	return zoom();
}

/**
 * The book closes while its page still turns and new styles still land, as when it is deleted
 * from the library: what was on its way finds no book and stops. Errors show up as page errors.
 */
async function closeMidway() {
	const core = state.core!;
	core.update({ ...state.settings, fontSize: state.settings.fontSize + 5 }, state.theme, readLook(host()));
	void core.next().catch(() => undefined);
	core.destroy();
	state.core = null;
	await settle(900);
	return true;
}

/** A tap on a link in the book: the footnotes it opened, and where the book is now. */
async function tapLink(selector: string) {
	const el = doc()?.querySelector(selector) as HTMLElement | null;
	if (!el) return null;
	const before = state.relocations.length;
	el.click();
	await settle(700);
	return { notes: state.notes.slice(), moved: state.relocations.length > before, label: state.relocations.at(-1)?.label ?? null };
}

/** Selects the words of an element in the book, as a finger would; what the reader was told. */
async function selectIn(selector: string) {
	const d = doc();
	const el = d?.querySelector(selector);
	if (!d || !el) return null;
	const range = d.createRange();
	range.selectNodeContents(el);
	const sel = d.getSelection()!;
	sel.removeAllRanges();
	sel.addRange(range);
	await settle(600);
	return state.selections.at(-1) ?? null;
}

/** The highlights drawn over the page: their rectangles, and the dots of notes. */
function marksDrawn() {
	const contents = state.core!.view.renderer.getContents() as unknown as { overlayer?: { element: SVGElement } }[];
	let rects = 0;
	let dots = 0;
	for (const c of contents) {
		rects += c.overlayer?.element.querySelectorAll("rect").length ?? 0;
		dots += c.overlayer?.element.querySelectorAll("circle").length ?? 0;
	}
	return { rects, dots };
}

async function clearSearch() {
	state.core!.clearSearch();
	await settle(300);
	return marksDrawn();
}

async function setMarks(list: { cfi: string; color: string; note: boolean }[]) {
	state.core!.setMarks(list);
	await settle(500);
	return marksDrawn();
}

/** A tap on the first highlight drawn: the place the reader was told of. */
async function tapMark() {
	const contents = state.core!.view.renderer.getContents() as unknown as { doc: Document; overlayer?: { element: SVGElement } }[];
	for (const c of contents) {
		const r = c.overlayer?.element.querySelector("rect");
		if (!r) continue;
		const x = Number(r.getAttribute("x")) + Number(r.getAttribute("width")) / 2;
		const y = Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2;
		const before = state.tapped.length;
		c.doc.documentElement.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y }));
		await settle(200);
		return state.tapped.length > before ? state.tapped.at(-1) : null;
	}
	return null;
}

/** Goes to a place: a search match, a bookmark. */
async function goToPlace(cfi: string) {
	await state.core!.goTo(cfi);
	await settle(600);
	return summary();
}

/** The whole search, as the window runs it: chapters and their matches. */
async function searchBook(query: string) {
	const groups: { label: string; hits: { cfi: string; match: string; pre: string }[] }[] = [];
	for await (const step of state.core!.search(query)) {
		if (step === "done") break;
		if (step.subitems?.length) groups.push({ label: step.label ?? "", hits: step.subitems.map((h) => ({ cfi: h.cfi, match: h.excerpt.match, pre: h.excerpt.pre })) });
	}
	return groups;
}

/**
 * A bookmark as the reader makes one: where the page on screen starts, with the page's text. Is it
 * on this page and not on the next; after bigger letters, does going to it find its page again?
 */
async function bookmarkTrip() {
	const core = state.core!;
	const bounds = () => pageBounds(core.progress?.cfi ?? "");
	const page = bounds();
	if (!page) return null;
	const mark = page.start;
	const text = core.pageText().replace(/\s+/g, " ").trim();
	const here = onPage(mark, page.start, page.end);
	await core.next();
	await settle(500);
	const next = bounds();
	const onNext = !!next && onPage(mark, next.start, next.end);
	core.update({ ...state.settings, fontSize: state.settings.fontSize + 6 }, state.theme, readLook(host()));
	await settle(700);
	await core.goTo(mark);
	await settle(700);
	const back = bounds();
	const found = !!back && onPage(mark, back.start, back.end);
	core.update(state.settings, state.theme, readLook(host()));
	await settle(500);
	return { text: text.slice(0, 60), here, onNext, found };
}

(window as unknown as { H: unknown }).H = { turning, pdfInfo, tint, chapters, open, step, goTo, update, docInfo, pwned, clickInBook, submitForm, cspProbe, summary, settle, bookFile, unreadable, covers, zoom, scrollZoomed, closeMidway, bookmarkTrip, tapLink, searchBook, goToPlace, selectIn, marksDrawn, setMarks, tapMark, clearSearch };
