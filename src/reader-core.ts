import { Overlayer } from "../vendor/foliate-js/overlayer.js";
import { TAG } from "../vendor/foliate-js/tags.js";
import type { Book, Progress, SearchStep, View } from "../vendor/foliate-js/view.js";
import { bookCss, type Look } from "./book-css";
import { isNoteRef, noteContent, noteLabel, type Footnote } from "./footnotes";
import { openBookFile } from "./open-book";
import { secureBook } from "./sanitize";
import { SPREAD_MIN_WIDTH, type ReaderSettings, type Theme } from "./settings";

export interface CoreOptions {
	file: File;
	settings: ReaderSettings;
	theme: Exclude<Theme, "auto">;
	look: Look;
	/** CFI from the card; empty means the start of the book. */
	location?: string | null;
	onRelocate?(progress: Progress): void;
	/** Tap in the middle of the page. */
	onToggleChrome?(): void;
	/** Only http(s) and mailto links reach this. */
	onExternalLink?(href: string): void;
	/** A footnote's mark was tapped: the note, for a window over the page. Without it the link goes there. */
	onFootnote?(note: Footnote): void;
	/** Text was selected in the book; null when the selection is gone. Pages of text only. */
	onSelection?(selection: TextSelection | null): void;
	/** A highlight was tapped. */
	onHighlight?(cfi: string): void;
}

export interface TextSelection {
	cfi: string;
	text: string;
}

/** A highlight as the book draws it. */
export interface Mark {
	cfi: string;
	/** CSS colour. */
	color: string;
	/** It has a note: a dot after the last word. */
	note: boolean;
}

const SVG = "http://www.w3.org/2000/svg";

/**
 * The selection on its words: a selection between elements (a paragraph taken whole) starts at the
 * first letter and ends after the last, so that its place is a place in the text.
 */
function onText(range: Range): Range {
	if (range.startContainer.nodeType === 3 && range.endContainer.nodeType === 3) return range;
	const doc = range.startContainer.ownerDocument;
	const root = range.commonAncestorContainer;
	if (!doc) return range;
	const walker = doc.createTreeWalker(root.nodeType === 3 ? root.parentNode ?? root : root, NodeFilter.SHOW_TEXT);
	let first: Text | null = null;
	let last: Text | null = null;
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (!n.textContent?.trim() || !range.intersectsNode(n)) continue;
		first ??= n as Text;
		last = n as Text;
	}
	if (!first || !last) return range;
	const r = doc.createRange();
	r.setStart(first, first === range.startContainer ? range.startOffset : 0);
	r.setEnd(last, last === range.endContainer ? range.endOffset : last.length);
	return r;
}

/** The colour over the words; a note adds a dot after the last of them, in the margin of the line. */
function drawMark(rects: DOMRectList, options: Record<string, unknown> = {}): SVGElement {
	const color = String(options.color ?? "#e8b931");
	const g = document.createElementNS(SVG, "g");
	g.append(Overlayer.highlight(rects, { color }));
	const last = rects[rects.length - 1];
	if (options.note && last) {
		const dot = document.createElementNS(SVG, "circle");
		dot.setAttribute("cx", String(last.right + 5));
		dot.setAttribute("cy", String(last.top + Math.min(6, last.height / 3)));
		dot.setAttribute("r", "3.5");
		dot.setAttribute("fill", color);
		g.append(dot);
	}
	return g;
}

const SAFE_EXTERNAL = /^(?:https?:|mailto:)/i;

/**
 * The back of a turning PDF page: white paper under each theme's tint (styles.css, data-tint).
 * sepia(0.32) brightness(0.97) and invert(0.9) hue-rotate(180deg) applied to white.
 */
export const PDF_PAPER: Record<Exclude<Theme, "auto">, { paper: string; dark: boolean }> = {
	light: { paper: "#ffffff", dark: false },
	sepia: { paper: "#f7f7f2", dark: false },
	night: { paper: "#1a1a1a", dark: true },
};
const TAP_SLOP = 12;
const TAP_MS = 450;

/**
 * The reader without Obsidian: one book in one element. The Obsidian view and the browser tests
 * both drive it through this class.
 */
export class ReaderCore {
	readonly view: View;
	readonly book: Book;
	private settings: ReaderSettings;
	private theme: Exclude<Theme, "auto">;
	private look: Look;
	private readonly observer: ResizeObserver;
	private readonly keyHandler = (e: KeyboardEvent) => this.onKey(e);
	private destroyed = false;
	/** Highlights to draw, by place; drawn again whenever their section comes on screen. */
	private marks = new Map<string, Mark>();
	private selection: { doc: Document; cfi: string } | null = null;
	private selectionTimer = 0;
	/** When a highlight was last tapped: that tap neither turns the page nor shows the bars. */
	private markTapped = 0;

	private constructor(
		private readonly host: HTMLElement,
		book: Book,
		view: View,
		private readonly opts: CoreOptions,
	) {
		this.book = book;
		this.view = view;
		this.settings = opts.settings;
		this.theme = opts.theme;
		this.look = opts.look;
		this.observer = new ResizeObserver(() => this.layout());
	}

	static async open(host: HTMLElement, opts: CoreOptions): Promise<ReaderCore> {
		const book = await openBookFile(opts.file);
		secureBook(book);
		const view = document.createElement(TAG.view) as View;
		view.classList.add("ars-reader-book");
		host.append(view);
		const core = new ReaderCore(host, book, view, opts);
		try {
			await core.start();
		} catch (e) {
			core.destroy();
			throw e;
		}
		return core;
	}

	private async start(): Promise<void> {
		const { view, opts } = this;
		view.addEventListener("relocate", (e) => {
			if (!this.destroyed) opts.onRelocate?.((e as CustomEvent<Progress>).detail);
		});
		view.addEventListener("load", (e) => {
			const { doc, index } = (e as CustomEvent<{ doc: Document; index: number }>).detail;
			this.onSectionLoad(doc, index);
		});
		view.addEventListener("external-link", (e) => {
			e.preventDefault();
			const href = (e as CustomEvent<{ href_: string }>).detail.href_;
			if (SAFE_EXTERNAL.test(href)) opts.onExternalLink?.(href);
		});
		// A footnote's mark: the note over the page; the link goes there only when there is no note
		view.addEventListener("link", (e) => {
			const { a, href } = (e as CustomEvent<{ a: Element; href: string }>).detail;
			if (!opts.onFootnote || !isNoteRef(a)) return;
			e.preventDefault();
			void this.showNote(href, noteLabel(a));
		});
		view.addEventListener("draw-annotation", (e) => {
			const { draw, annotation } = (e as CustomEvent<{ draw: (f: typeof drawMark, o: Record<string, unknown>) => void; annotation: Mark & { value: string } }>).detail;
			draw(drawMark, { color: annotation.color, note: annotation.note });
		});
		view.addEventListener("create-overlay", (e) => {
			const { index } = (e as CustomEvent<{ index: number }>).detail;
			for (const m of this.marks.values()) if (this.indexOf(m.cfi) === index) void this.drawMark(m);
		});
		view.addEventListener("show-annotation", (e) => {
			const { value } = (e as CustomEvent<{ value: string }>).detail;
			if (!this.marks.has(value)) return;
			this.markTapped = performance.now();
			opts.onHighlight?.(value);
		});
		this.host.addEventListener("keydown", this.keyHandler);
		await view.open(this.book);
		this.applyLayout();
		this.applyStyles();
		this.observer.observe(this.host);
		await view.init({ lastLocation: opts.location || null, showTextStart: false });
	}

	get isFixedLayout(): boolean {
		return this.view.isFixedLayout;
	}

	get progress(): Progress | null {
		return this.view.lastLocation;
	}

	/** The note an href points to, for the window over the page; null when it is no footnote. */
	async noteAt(href: string, label = ""): Promise<Footnote | null> {
		const resolved = this.view.resolveNavigation(href);
		if (!resolved || typeof resolved.index !== "number" || !resolved.anchor) return null;
		const doc = await this.book.sections[resolved.index]?.createDocument?.();
		if (!doc) return null;
		const hit = resolved.anchor(doc);
		const el = hit instanceof Range
			? (hit.startContainer instanceof Element ? hit.startContainer : hit.startContainer.parentElement)
			: hit;
		if (!el || !(el instanceof Element) || el === doc.documentElement || el === doc.body) return null;
		const note = noteContent(el, label);
		return note ? { href, label, ...note } : null;
	}

	private async showNote(href: string, label: string): Promise<void> {
		let note: Footnote | null = null;
		try {
			note = await this.noteAt(href, label);
		} catch (e) {
			console.warn("[ars-reader] footnote", href, e);
		}
		if (this.destroyed) return;
		if (note) this.opts.onFootnote?.(note);
		else void this.view.goTo(href);
	}

	/** Matches of the query, chapter by chapter; foliate outlines them on the pages. */
	search(query: string): AsyncGenerator<SearchStep | "done"> {
		return this.view.search({
			query, matchCase: false, matchDiacritics: false, matchWholeWords: false,
			// An amber frame round each match: not one of the highlight colours
			draw: Overlayer.outline, drawOptions: { color: "#c47f17", width: 2, radius: 3 },
		});
	}

	clearSearch(): void {
		try {
			this.view.clearSearch();
		} catch {
			// a book that is closing has nothing to clear
		}
	}

	// ── highlights ──

	private indexOf(cfi: string): number | undefined {
		try {
			return this.view.resolveNavigation(cfi)?.index;
		} catch {
			return undefined;
		}
	}

	private drawMark(m: Mark): Promise<unknown> {
		return this.view.addAnnotation({ value: m.cfi, color: m.color, note: m.note }).catch(() => undefined);
	}

	/** The highlights to show: new ones are drawn, changed ones drawn again, gone ones taken off. */
	setMarks(list: readonly Mark[]): void {
		if (this.destroyed || this.isFixedLayout) return;
		const next = new Map(list.map((m) => [m.cfi, m]));
		for (const cfi of this.marks.keys()) {
			if (!next.has(cfi)) void this.view.deleteAnnotation({ value: cfi }).catch(() => undefined);
		}
		for (const m of next.values()) {
			const old = this.marks.get(m.cfi);
			if (!old || old.color !== m.color || old.note !== m.note) void this.drawMark(m);
		}
		this.marks = next;
	}

	/** The selection goes, the bar with it. */
	clearSelection(): void {
		this.selection = null;
		try {
			this.view.deselect();
		} catch {
			// nothing selected in a closed book
		}
	}

	private watchSelection(doc: Document, index: number): void {
		window.clearTimeout(this.selectionTimer);
		this.selectionTimer = window.setTimeout(() => {
			if (this.destroyed || this.isFixedLayout) return;
			const sel = doc.getSelection();
			const range = sel && !sel.isCollapsed && sel.rangeCount ? sel.getRangeAt(0) : null;
			const text = range?.toString().trim() ?? "";
			if (!range || !text) {
				if (this.selection?.doc === doc) {
					this.selection = null;
					this.opts.onSelection?.(null);
				}
				return;
			}
			let cfi: string;
			try {
				cfi = this.view.getCFI(index, onText(range));
			} catch {
				return;
			}
			this.selection = { doc, cfi };
			this.opts.onSelection?.({ cfi, text: range.toString() });
		}, 250);
	}

	/** The text on the page on screen; none on a page that is a picture (PDF, comics). */
	pageText(): string {
		try {
			return this.view.lastLocation?.range?.toString() ?? "";
		} catch {
			return "";
		}
	}

	next(): Promise<void> {
		return this.view.next();
	}

	prev(): Promise<void> {
		return this.view.prev();
	}

	goLeft(): Promise<void> {
		return this.view.goLeft();
	}

	goRight(): Promise<void> {
		return this.view.goRight();
	}

	goTo(target: string | number): Promise<unknown> {
		return this.view.goTo(target);
	}

	goToFraction(fraction: number): Promise<void> {
		return this.view.goToFraction(Math.min(1, Math.max(0, fraction)));
	}

	update(settings: ReaderSettings, theme: Exclude<Theme, "auto">, look: Look): void {
		this.settings = settings;
		this.theme = theme;
		this.look = look;
		this.applyLayout();
		this.applyStyles();
	}

	/** Number of pages shown side by side right now. */
	get columns(): number {
		if (this.settings.flow === "scrolled" || this.isFixedLayout) return 1;
		return this.view.renderer.heads?.length ?? 1;
	}

	/** A PDF: pages are pictures, the theme can only tint them. */
	get isPdf(): boolean {
		return (this.book as { kind?: string }).kind === "pdf";
	}

	private applyStyles(): void {
		const r = this.view.renderer;
		r.setStyles?.(bookCss(this.settings, this.theme, this.look));
		if (this.isPdf) this.view.setAttribute("data-tint", this.theme);
		if (this.isFixedLayout) {
			// Comics and fixed-layout pages keep their own colours: their back is white paper
			const { paper, dark } = this.isPdf ? PDF_PAPER[this.theme] : PDF_PAPER.light;
			r.setAttribute("paper", paper);
			r.setAttribute("paper-dark", String(dark));
		}
	}

	private applyLayout(): void {
		const r = this.view.renderer;
		const s = this.settings;
		const set = (name: string, value: string) => {
			if (r.getAttribute(name) !== value) r.setAttribute(name, value);
		};
		set("turn", s.turn);
		// «Only a tap on the edge»: a finger pulling the page does not turn it
		set("drag", s.turnBy === "tap" ? "off" : "on");
		if (this.isFixedLayout) return;
		set("flow", s.flow);
		set("gap", `${s.margin}%`);
		set("margin", "28px");
		set("max-inline-size", "680px");
		this.layout();
		if (s.turn !== "none") r.setAttribute("animated", "");
		else r.removeAttribute("animated");
	}

	/** Two pages only when wide enough; the paginator itself keeps one page in portrait. */
	private layout(): void {
		if (this.destroyed || this.isFixedLayout) return;
		const wide = this.host.clientWidth >= SPREAD_MIN_WIDTH;
		const count = this.settings.spread === "auto" && wide ? "2" : "1";
		const r = this.view.renderer;
		if (r.getAttribute("max-column-count") !== count) r.setAttribute("max-column-count", count);
	}

	private onSectionLoad(doc: Document, index: number): void {
		doc.addEventListener("keydown", (e) => this.onKey(e));
		doc.addEventListener("selectionchange", () => this.watchSelection(doc, index));
		let start: { x: number; y: number; t: number } | null = null;
		doc.addEventListener("pointerdown", (e) => {
			start = e.isPrimary ? { x: e.screenX, y: e.screenY, t: e.timeStamp } : null;
		}, { passive: true });
		doc.addEventListener("pointerup", (e) => {
			const s = start;
			start = null;
			if (!s || !e.isPrimary || e.button > 0) return;
			const moved = Math.hypot(e.screenX - s.x, e.screenY - s.y) > TAP_SLOP;
			if (moved || e.timeStamp - s.t > TAP_MS) return;
			const target = e.target as Element | null;
			if (target?.closest?.("a[href], button, input, select, textarea, audio, video, summary")) return;
			const selection = doc.getSelection();
			if (selection && !selection.isCollapsed) return;
			this.onTap(doc, e.clientX);
		});
	}

	private onTap(doc: Document, clientX: number): void {
		const frame = doc.defaultView?.frameElement;
		const box = this.host.getBoundingClientRect();
		if (!frame || box.width === 0) return;
		const x = (frame.getBoundingClientRect().left + clientX - box.left) / box.width;
		// «Only pulling the page»: no tap turns it, a tap anywhere hides or shows the bars
		const edges = this.settings.turnBy !== "drag";
		const act = () => {
			// A tap on a highlight opens it, and does nothing else
			if (this.destroyed || performance.now() - this.markTapped < 600) return;
			if (edges && x < 0.3) void this.goLeft();
			else if (edges && x > 0.7) void this.goRight();
			else this.opts.onToggleChrome?.();
		};
		// After touchend the paginator snaps to the nearest page in the next frame; turning the page
		// before that gets undone. Two frames later the snap is done.
		window.setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(act)), 0);
	}

	private onKey(e: KeyboardEvent): void {
		if (this.destroyed || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
		const target = e.target as HTMLElement | null;
		if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
		const act: Record<string, () => Promise<void>> = {
			ArrowLeft: () => this.goLeft(),
			ArrowRight: () => this.goRight(),
			ArrowUp: () => this.prev(),
			ArrowDown: () => this.next(),
			PageUp: () => this.prev(),
			PageDown: () => this.next(),
			" ": () => (e.shiftKey ? this.prev() : this.next()),
		};
		const fn = act[e.key];
		if (!fn) return;
		if (this.settings.flow === "scrolled" && (e.key === "ArrowUp" || e.key === "ArrowDown")) return;
		e.preventDefault();
		void fn();
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		window.clearTimeout(this.selectionTimer);
		this.host.removeEventListener("keydown", this.keyHandler);
		this.observer.disconnect();
		try {
			this.view.close();
		} catch {
			// a half-opened book has nothing to close
		}
		(this.book as { destroy?: () => void }).destroy?.();
		this.view.remove();
	}
}
