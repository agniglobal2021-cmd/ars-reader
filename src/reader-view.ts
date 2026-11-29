import { FileView, Notice, Platform, setIcon, type Menu, type TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { isCFI } from "../vendor/foliate-js/epubcfi.js";
import type { Progress, TOCItem } from "../vendor/foliate-js/view.js";
import { AppearanceModal } from "./appearance";
import { readLook, resolveTheme } from "./book-css";
import { bookData, formatOf, type BookData } from "./book-meta";
import { bookmarkLabel, excerptOf, onPage, pageBounds, sortBookmarks, type Bookmark } from "./bookmarks";
import { STATUS, type FileFacts, type Position } from "./card";
import { ConfirmModal } from "./dialogs";
import { HighlightNoteModal } from "./highlight-note";
import { COLORS, cssOf, DEFAULT_COLOR, sortHighlights, type ColorName, type Highlight } from "./highlights";
import { bookChapters, chapterIndex, chapterOf, type Chapter } from "./chapters";
import { openBookCollections } from "./collections-ui";
import { partialMd5 } from "./fingerprint";
import { BOOK_EXTENSIONS, explainOpenError, MIME, READER_EXTENSIONS } from "./formats";
import type { Footnote } from "./footnotes";
import { FULLSCREEN, setFullscreen } from "./fullscreen";
import { Sitting } from "./sessions";
import { coverOf } from "./book-file";
import type ReaderPlugin from "./main";
import { cardName } from "./names";
import { ReaderCore, type TextSelection } from "./reader-core";
import { SearchModal, type SearchState } from "./search-modal";
import { SAVE_EVERY_MS } from "./settings";
import { ThoughtModal } from "./thought-modal";
import { TocModal, type ChapterMark, type TocTab } from "./toc-modal";
import { whenIndexed } from "./vault";

export const VIEW_TYPE = "ars-reader";
export { BOOK_EXTENSIONS };

const IMMERSIVE = FULLSCREEN;
const HINT_MS = 7000;

/** A book opened without a card: the form waits until the book is on screen. */
interface FirstOpen {
	facts: FileFacts;
	data: BookData;
	ticket: number;
	asked: boolean;
}

export class ReaderView extends FileView {
	private core: ReaderCore | null = null;
	private card: TFile | null = null;
	private outline: TFile | null = null;
	private title = "";
	private latest: Position | null = null;
	private saved = "";
	/** The sitting being read now, for the reading journal. */
	private readonly sitting = new Sitting();
	/** The page colour of the current theme, for the edges of the screen in full screen. */
	private pageBg = "";
	private reachedEnd = false;
	private furthest = 0;
	private loading = 0;
	private chapters: Chapter[] = [];
	private chapterMap = new Map<TOCItem, number>();
	/** Top-level chapter of the place on screen. */
	private chapter: number | null = null;
	/** The book moved to another chapter and the outline has not caught up yet. */
	private pendingFollow = false;
	private readonly hinted = new Set<number>();
	private hintEl: HTMLElement | null = null;
	private hintTimer = 0;
	private first: FirstOpen | null = null;
	/** The file's fingerprint: bookmark links name the book by it. */
	private fingerprint = "";
	/** The card's «## Закладки», as last read. */
	private bookmarks: Bookmark[] = [];
	/** The card's «## Выделения», as last read. */
	private highlights: Highlight[] = [];
	/** Text selected in the book, while it is. */
	private selection: TextSelection | null = null;
	/** The bar of colours under selected text. */
	private selBar: HTMLElement | null = null;
	private bookmarkTicket = 0;
	/** A place to open at instead of the card's (a bookmark link), until the book is on screen. */
	private pendingAt: string | null = null;
	private bookmarkEl: HTMLElement | null = null;
	private ribbonEl: HTMLElement | null = null;
	/** A footnote's window over the page. */
	private noteEl: HTMLElement | null = null;
	/** The last search in this book: the window opens with it. */
	private search: SearchState = { query: "", groups: [], done: false };
	private stageEl!: HTMLElement;
	private footerEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private sliderEl!: HTMLInputElement;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: ReaderPlugin) {
		super(leaf);
		this.navigation = true;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.title || this.file?.basename || "Читальня";
	}

	getIcon(): string {
		return "book-open";
	}

	canAcceptExtension(extension: string): boolean {
		return READER_EXTENSIONS.includes(extension);
	}

	private get labels(): string[] {
		return this.chapters.map((c) => c.label);
	}

	async onOpen(): Promise<void> {
		await super.onOpen();
		// Each button goes to the left of the ones before it: the bookmark stands rightmost, by ⋮
		this.bookmarkEl = this.addAction(this.plugin.icon(["bookmark"]), "Закладка", () => void this.toggleBookmark());
		this.bookmarkEl.addClass("ars-reader-bookmark");
		this.addAction("list", "Оглавление", () => void this.openToc());
		this.addAction("search", "Поиск по книге", () => this.openSearch());
		this.addAction(this.plugin.icon(["notebook-pen", "file-pen-line", "file-edit", "pencil"]), "Конспект", () => void this.openOutline());
		this.addAction("plus", "Мысль в конспект", () => this.openThought());
		this.registerInterval(window.setInterval(() => void this.save(), SAVE_EVERY_MS));
		this.registerDomEvent(document, "visibilitychange", () => {
			if (document.visibilityState === "hidden") {
				void this.endSitting();
				void this.save();
			} else this.checkSitting();
		});
		this.registerEvent(this.app.workspace.on("css-change", () => this.applySettings()));
		this.registerDomEvent(window, "resize", () => this.fitChrome());
		// Bookmarks written on the other device, or changed by hand in the card
		this.registerEvent(this.app.metadataCache.on("changed", (file) => {
			if (file.path === this.card?.path) void this.loadMarks();
		}));
	}

	/** `at`: a place in the book to open at (a bookmark's link), instead of where you stopped. */
	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = state as { file?: unknown; at?: unknown } | null;
		const at = typeof s?.at === "string" && isCFI.test(s.at) ? s.at : null;
		if (at && s?.file === this.file?.path && this.core) void this.core.goTo(at);
		else if (at) this.pendingAt = at;
		await super.setState(state, result);
	}

	/** The open book goes to a place (a bookmark's link); a book still opening goes there once it is on screen. */
	goToPlace(at: string): void {
		if (this.core) void this.core.goTo(at);
		else this.pendingAt = at;
	}

	onResize(): void {
		this.fitChrome();
	}

	/**
	 * On phones Obsidian's floating bottom bar lies over the page: the text and the footer stay
	 * above it. With the bars hidden (tap in the middle) the page takes the whole screen again.
	 */
	private fitChrome(): void {
		let inset = 0;
		if (Platform.isMobile && !this.containerEl.hasClass(IMMERSIVE)) {
			const nav = document.querySelector<HTMLElement>(".mobile-navbar");
			if (nav) {
				const css = getComputedStyle(nav);
				const n = nav.getBoundingClientRect();
				const c = this.contentEl.getBoundingClientRect();
				if (css.display !== "none" && css.position === "fixed" && n.height > 0 && n.top < c.bottom && n.bottom > c.top) {
					inset = Math.ceil(c.bottom - n.top);
				}
			}
		}
		this.contentEl.style.setProperty("--ars-reader-bottom-inset", `${inset}px`);
		this.contentEl.toggleClass("has-bottom-inset", inset > 0);
	}

	onPaneMenu(menu: Menu, source: string): void {
		menu.addItem((i) => i.setTitle("Вид").setIcon("type").onClick(() => this.openAppearance()));
		menu.addItem((i) => i.setTitle("Закладки").setIcon(this.plugin.icon(["bookmark"])).onClick(() => void this.openToc("bookmarks")));
		menu.addItem((i) => i.setTitle("Поиск по книге").setIcon("search").onClick(() => this.openSearch()));
		menu.addItem((i) => i.setTitle("Данные книги").setIcon(this.plugin.icon(["square-pen", "pencil-line", "pencil"])).onClick(() => void this.openData()));
		menu.addItem((i) => i.setTitle("Карточка книги").setIcon("file-text").onClick(() => void this.openCard()));
		const card = this.card;
		if (card) {
			menu.addItem((i) => i.setTitle("В коллекцию…").setIcon(this.plugin.icon(["folder-plus", "plus"]))
				.onClick(() => openBookCollections(this.app, this.plugin.cards, card, card.basename)));
		}
		const file = this.file;
		if (file?.extension === "pdf") {
			menu.addItem((i) => i.setTitle("Открыть в просмотрщике PDF").setIcon("file-search").onClick(() => void this.plugin.openPdfViewer(file, this.leaf)));
		}
		super.onPaneMenu(menu, source);
	}

	async onLoadFile(file: TFile): Promise<void> {
		await super.onLoadFile(file);
		const ticket = ++this.loading;
		// Opened from a bookmark's link: there, not where you stopped
		const at = this.pendingAt;
		this.pendingAt = null;
		this.build();
		this.showMessage("Открываю книгу…");
		try {
			const bytes = new Uint8Array(await this.app.vault.readBinary(file));
			if (ticket !== this.loading) return;
			const fingerprint = partialMd5(bytes);
			this.fingerprint = fingerprint;
			const cards = this.plugin.cards;
			// Right after Obsidian starts the note index may still be loading: a card is not seen yet
			await whenIndexed(this.app);
			if (ticket !== this.loading) return;
			let card = cards.find(file, fingerprint);
			const location = at ?? (card ? cards.location(card) : null);
			const format = formatOf(file.name);
			const book = new File([bytes], file.name, { type: MIME[format] ?? "" });
			const core = await ReaderCore.open(this.stageEl, {
				file: book,
				settings: this.plugin.settings,
				theme: this.theme(),
				look: this.paintChrome(),
				location,
				onRelocate: (p) => this.onRelocate(p),
				onToggleChrome: () => this.toggleChrome(),
				onExternalLink: (href) => window.open(href, "_blank"),
				onFootnote: (note) => this.showNote(note),
				onSelection: (sel) => this.onSelection(sel),
				onHighlight: (cfi) => this.openHighlight(cfi),
			});
			if (ticket !== this.loading) {
				core.destroy();
				return;
			}
			this.core = core;
			this.stageEl.querySelector(".ars-reader-message")?.remove();
			// A bookmark's link that came while the book was opening
			if (this.pendingAt) {
				void core.goTo(this.pendingAt);
				this.pendingAt = null;
			}
			const data = bookData(core.book.metadata, file.basename);
			this.chapters = bookChapters(core, data.title);
			this.chapterMap = chapterIndex(this.chapters);
			this.chapter = chapterOf(this.chapterMap, core.progress?.tocItem);
			this.title = data.title;
			// Gone to a bookmark: that is where you read now, the card hears of it
			this.saved = at ? "" : location ?? "";
			// The book took a moment to open; the index may know the card by now. Never make it twice.
			card ??= cards.find(file, fingerprint);
			if (card) {
				// The book is open by now: a card that cannot be written must not take the book away
				try {
					await this.keepCard(card, file, data, fingerprint);
				} catch (e) {
					console.error("[ars-reader] card", e);
					new Notice(`Читальня: карточка книги не записалась, место не запомнится. ${e instanceof Error ? e.message : ""}`, 10000);
					card = null;
				}
				if (ticket !== this.loading) return;
				if (card) this.useCard(card, cards.title(card) || data.title);
			} else {
				this.first = { facts: { book: file, fingerprint, format, translator: data.translator }, data, ticket, asked: false };
			}
			this.updateHeader();
			// «Открывать книгу во весь экран»: only the page; a tap in the middle brings the bars back
			if (this.plugin.settings.fullscreen) this.setImmersive(true);
			this.askFirst();
		} catch (e) {
			if (ticket !== this.loading) return;
			console.error("[ars-reader]", e);
			this.showMessage(explainOpenError(e), true);
		}
	}

	/** The book's title in the tab and in the header. Obsidian puts the file name there after a rename. */
	private updateHeader(): void {
		(this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
	}

	private useCard(card: TFile, title: string): void {
		const cards = this.plugin.cards;
		this.card = card;
		this.first = null;
		this.outline = cards.outlineOf(card);
		this.furthest = Math.max(this.furthest, cards.furthest(card));
		this.title = title;
		this.updateHeader();
		this.checkSitting();
		void this.loadMarks();
	}

	/** You are reading this book now: it is on screen and the app is in front. */
	private reading(): boolean {
		return document.visibilityState === "visible" && this.containerEl.isShown() && !!this.core;
	}

	/** A sitting starts when the book comes on screen and ends when it goes. */
	checkSitting(): void {
		if (!this.reading()) {
			void this.endSitting();
			return;
		}
		if (this.card && this.latest && !this.sitting.active) this.sitting.touch(this.latest.percent);
	}

	/** The sitting is over: a line in this device's journal, if it lasted a minute. */
	private async endSitting(): Promise<void> {
		const card = this.card;
		const s = this.sitting.end();
		if (!card || !s) return;
		try {
			await this.plugin.journal.write(card, s);
		} catch (e) {
			console.error("[ars-reader] journal", e);
		}
	}

	/**
	 * A known card: a 0.1 card moves into «Книги», one not started becomes «читаю», an old one gets
	 * its cover. A card made by hand gets the file's fingerprint: bookmark links find the book by it.
	 */
	private async keepCard(card: TFile, book: TFile, data: BookData, fingerprint: string): Promise<void> {
		const cards = this.plugin.cards;
		if (await cards.relocate(card, book, cardName(data))) {
			new Notice(`Читальня: карточка книги переехала в «${this.plugin.settings.cardsFolder}».`, 6000);
		}
		await cards.markOpened(card);
		if (cards.linkedBook(card)?.path === book.path) await cards.keepFingerprint(card, fingerprint);
		const core = this.core;
		if (core && !cards.cover(card)) {
			void this.plugin.library.coverFromBook(card, core.book).catch((e) => console.error("[ars-reader] cover", e));
		}
	}

	/**
	 * First open of a book without a card: the form «Данные книги», filled from the file. Only once
	 * the book is on screen: a tab restored in the background at start-up waits until you look at it.
	 */
	askFirst(force = false): void {
		const first = this.first;
		if (!first || (first.asked && !force) || !this.core || first.ticket !== this.loading) return;
		if (!this.containerEl.isShown()) return;
		first.asked = true;
		void (async () => {
			const cover = this.core ? await coverOf(this.core.book) : null;
			const got = await this.plugin.library.firstOpen(first.facts, first.data, cover);
			if (first.ticket !== this.loading || this.first !== first) return;
			if (!got) {
				new Notice("Читальня: книга без карточки — место не запомнится. Заполнить данные можно в меню ⋮ → «Данные книги».", 8000);
				return;
			}
			this.useCard(got.card, got.title);
			void this.save();
		})().catch((e) => {
			console.error("[ars-reader] first open", e);
			new Notice(`Читальня: карточка книги не записалась. ${e instanceof Error ? e.message : ""}`, 10000);
		});
	}

	/** «Данные книги»: the form for this book's card, or the first-open form when there is none yet. */
	async openData(): Promise<void> {
		const card = this.card;
		if (card) {
			await this.save();
			await this.plugin.library.openEdit(card, (c, fields) => this.plugin.cardChanged(c, fields.title));
			return;
		}
		if (this.first) this.askFirst(true);
	}

	/** The card was edited elsewhere (its own header, the library): the title follows. */
	cardChanged(card: TFile, title: string): void {
		if (this.card !== card) return;
		this.title = title;
		this.outline = this.plugin.cards.outlineOf(card) ?? this.outline;
		this.updateHeader();
	}

	async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		this.updateHeader();
	}

	async onUnloadFile(file: TFile): Promise<void> {
		this.loading++;
		await this.endSitting();
		await this.save();
		this.teardown();
		await super.onUnloadFile(file);
	}

	async onClose(): Promise<void> {
		this.loading++;
		await this.endSitting();
		await this.save();
		this.teardown();
		await super.onClose();
	}

	private teardown(): void {
		this.core?.destroy();
		this.core = null;
		this.card = null;
		this.outline = null;
		this.latest = null;
		this.saved = "";
		this.reachedEnd = false;
		this.furthest = 0;
		this.title = "";
		this.chapters = [];
		this.chapterMap = new Map();
		this.chapter = null;
		this.pendingFollow = false;
		this.first = null;
		this.fingerprint = "";
		this.bookmarks = [];
		this.highlights = [];
		this.bookmarkTicket++;
		this.markPage();
		this.hideNote();
		this.selection = null;
		this.hideSelBar();
		this.search = { query: "", groups: [], done: false };
		this.hinted.clear();
		this.hideHint();
		this.setImmersive(false);
	}

	private build(): void {
		this.teardown();
		const el = this.contentEl;
		el.empty();
		el.addClass("ars-reader");
		this.stageEl = el.createDiv({ cls: "ars-reader-stage" });
		// A ribbon over the corner of a page with a bookmark: seen in full screen too
		this.ribbonEl = this.stageEl.createDiv({ cls: "ars-reader-ribbon", attr: { "aria-hidden": "true" } });
		this.footerEl = el.createDiv({ cls: "ars-reader-footer" });
		this.sliderEl = this.footerEl.createEl("input", {
			cls: "ars-reader-slider",
			attr: { type: "range", min: "0", max: "1", step: "0.001", value: "0", "aria-label": "Место в книге" },
		});
		this.sliderEl.addEventListener("change", () => void this.core?.goToFraction(Number(this.sliderEl.value)));
		this.statusEl = this.footerEl.createDiv({ cls: "ars-reader-status" });
		requestAnimationFrame(() => this.fitChrome());
	}

	private showMessage(text: string, error = false): void {
		if (error) this.stageEl.empty();
		this.stageEl.querySelector(".ars-reader-message")?.remove();
		this.stageEl.createDiv({ cls: `ars-reader-message${error ? " is-error" : ""}`, text });
	}

	private theme() {
		return resolveTheme(this.plugin.settings.theme, document.body.hasClass("theme-dark"));
	}

	applySettings(): void {
		const look = this.paintChrome();
		this.core?.update(this.plugin.settings, this.theme(), look);
	}

	/** Footer and empty space take the page colour of the current theme; full screen, the whole screen. */
	private paintChrome() {
		const look = readLook(this.contentEl);
		const p = look.palettes[this.theme()];
		this.contentEl.style.setProperty("--ars-reader-page-bg", p.bg);
		this.contentEl.style.setProperty("--ars-reader-page-fg", p.fg);
		// A footnote's window speaks in the book's own letter
		this.contentEl.style.setProperty("--ars-reader-note-font", this.plugin.settings.font === "sans" ? look.sans : look.serif);
		this.pageBg = p.bg;
		if (this.containerEl.hasClass(IMMERSIVE)) this.syncImmersive(this.app.workspace.getActiveViewOfType(ReaderView) === this);
		return look;
	}

	private onRelocate(p: Progress): void {
		// A page turned under the footnote's window: the window goes, and the bar of a selection
		this.hideNote();
		if (!this.selection) this.hideSelBar();
		const percent = Math.round((p.fraction ?? 0) * 100);
		const chapter = p.tocItem?.label?.replace(/\s+/g, " ").trim() ?? "";
		this.latest = { cfi: p.cfi, percent, chapter };
		this.furthest = Math.max(this.furthest, percent);
		if (this.card && this.reading()) this.sitting.touch(percent);
		const renderer = this.core?.view.renderer as { atEnd?: boolean } | undefined;
		if (renderer?.atEnd) this.reachedEnd = true;
		const parts = [chapter];
		if (this.core?.isFixedLayout && p.section) {
			// PDF and comics: real pages, no reading-time estimate
			parts.push(`стр. ${p.section.current + 1} из ${p.section.total}`, `${percent}%`);
		} else {
			parts.push(`${percent}%`);
			const left = p.time?.section;
			if (left && left > 0.5) parts.push(`${Math.round(left)} мин до конца главы`);
		}
		this.statusEl.setText(parts.filter(Boolean).join(" · "));
		if (document.activeElement !== this.sliderEl) this.sliderEl.value = String(p.fraction ?? 0);
		this.markPage();

		if (!this.chapters.length) return;
		const k = chapterOf(this.chapterMap, p.tocItem);
		if (k !== this.chapter) {
			const prev = this.chapter;
			this.chapter = k;
			if (k !== null) this.pendingFollow = true;
			if (prev !== null && k === prev + 1) void this.maybeHint(prev);
		}
		if (this.pendingFollow) this.followOutline();
	}

	/**
	 * Book leads: the outline beside the book scrolls to the chapter you are reading. A hidden
	 * outline catches up when it shows; one you are typing in waits for the next page.
	 */
	followOutline(): void {
		const outline = this.outline;
		const k = this.chapter;
		if (!outline || k === null) {
			this.pendingFollow = false;
			return;
		}
		const view = this.plugin.outlines.visibleView(outline);
		if (!view) return;
		const r = this.plugin.outlines.scrollToChapter(view, this.labels, k);
		if (r !== "busy") this.pendingFollow = false;
	}

	/** You turned into the next chapter and the one behind has no skeleton yet: a short reminder. */
	private async maybeHint(k: number): Promise<void> {
		const outline = this.outline;
		if (!outline || this.hinted.has(k)) return;
		let done: boolean[];
		try {
			done = await this.plugin.outlines.skeleton(outline, this.labels);
		} catch {
			return;
		}
		if (done[k] || this.chapter !== k + 1 || !this.core || this.outline !== outline) return;
		this.hinted.add(k);
		this.showHint(k);
	}

	private showHint(k: number): void {
		this.hideHint();
		const el = this.stageEl.createEl("button", {
			cls: "ars-reader-hint",
			text: "Скелет главы →",
			attr: { type: "button", "aria-label": `Скелет главы «${this.chapters[k]?.label ?? ""}»` },
		});
		el.addEventListener("click", () => {
			this.hideHint();
			void this.openOutline(k, true);
		});
		this.hintEl = el;
		this.hintTimer = window.setTimeout(() => this.hideHint(), HINT_MS);
	}

	private hideHint(): void {
		window.clearTimeout(this.hintTimer);
		this.hintEl?.remove();
		this.hintEl = null;
	}

	/** Writes the place into the card: on close, when the app goes to the background, and every 30 seconds. */
	private async save(): Promise<void> {
		const card = this.card;
		const pos = this.latest;
		if (!card || !pos || (pos.cfi === this.saved && !this.reachedEnd)) return;
		const reachedEnd = this.reachedEnd;
		this.saved = pos.cfi;
		this.reachedEnd = false;
		try {
			await this.plugin.cards.savePosition(card, pos, reachedEnd);
		} catch (e) {
			console.error("[ars-reader] save", e);
			this.saved = "";
		}
	}

	private toggleChrome(): void {
		this.setImmersive(!this.containerEl.hasClass(IMMERSIVE));
	}

	private setImmersive(on: boolean): void {
		this.containerEl.toggleClass(IMMERSIVE, on);
		this.syncImmersive(this.app.workspace.getActiveViewOfType(ReaderView) === this);
		this.fitChrome();
	}

	/**
	 * On iPhone and iPad full screen hides all of Obsidian's bars and the clock line, but only while
	 * the book is the active pane. On a computer the book's own bars hide.
	 */
	syncImmersive(active: boolean): void {
		if (Platform.isMobile) setFullscreen(active && this.containerEl.hasClass(IMMERSIVE), this.pageBg);
	}

	/** Table of contents and, beside it, the bookmarks. */
	async openToc(tab: TocTab = "toc"): Promise<void> {
		const core = this.core;
		if (!core) return;
		const marks = await this.chapterMarks().catch(() => new Map<TOCItem, ChapterMark>());
		await this.loadMarks();
		if (this.core !== core) return;
		new TocModal(this.app, {
			toc: core.book.toc ?? [],
			current: core.progress?.tocItem?.href,
			go: (href) => void core.goTo(href),
			marks,
			tab,
			bookmarks: {
				available: !!this.card,
				list: () => sortBookmarks(this.bookmarks),
				here: () => new Set(this.pageMarks().map((b) => b.cfi)),
				go: (cfi) => void core.goTo(cfi),
				remove: (cfi) => this.removeBookmarks([cfi]),
			},
			highlights: {
				available: !!this.card && !core.isFixedLayout,
				list: () => sortHighlights(this.highlights),
				go: (cfi) => void core.goTo(cfi),
				remove: (cfi) => this.removeHighlight(cfi),
			},
		}).open();
	}

	// ── footnotes ──

	/** The note in a window over the page; «Перейти к сноске» goes to it, a tap beside it closes it. */
	private showNote(note: Footnote): void {
		this.hideNote();
		const layer = this.stageEl.createDiv({ cls: "ars-reader-note-layer" });
		layer.addEventListener("click", (e) => {
			if (e.target === layer) this.hideNote();
		});
		const card = layer.createDiv({ cls: "ars-reader-note", attr: { role: "dialog", "aria-label": "Сноска" } });
		const head = card.createDiv({ cls: "ars-reader-note-head" });
		head.createSpan({ cls: "ars-reader-note-title", text: note.label ? `Сноска ${note.label}` : "Сноска" });
		const go = head.createEl("button", { cls: "ars-reader-note-go", text: "Перейти к сноске", attr: { type: "button" } });
		go.addEventListener("click", () => {
			this.hideNote();
			void this.core?.goTo(note.href);
		});
		const close = head.createEl("button", { cls: "clickable-icon ars-reader-note-close", attr: { type: "button", "aria-label": "Закрыть" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.hideNote());
		card.createDiv({ cls: "ars-reader-note-body" }).append(note.body);
		this.noteEl = layer;
	}

	private hideNote(): void {
		this.noteEl?.remove();
		this.noteEl = null;
	}

	// ── search ──

	/** «Поиск по книге»: the window opens with the last search of this book. */
	openSearch(): void {
		const core = this.core;
		if (!core) return;
		new SearchModal(this.app, {
			state: this.search,
			run: (query) => core.search(query),
			go: (cfi) => void core.goTo(cfi),
			clear: () => core.clearSearch(),
		}).open();
	}

	// ── bookmarks ──

	/** The card's bookmarks and highlights again: after a change here, on the other device or by hand. */
	private async loadMarks(): Promise<void> {
		const card = this.card;
		const ticket = ++this.bookmarkTicket;
		let got: { bookmarks: Bookmark[]; highlights: Highlight[] } = { bookmarks: [], highlights: [] };
		if (card) {
			try {
				got = await this.plugin.cards.marks(card);
			} catch (e) {
				console.error("[ars-reader] marks", e);
				return;
			}
		}
		if (ticket !== this.bookmarkTicket || this.card !== card) return;
		this.bookmarks = got.bookmarks;
		this.highlights = got.highlights;
		this.markPage();
		this.drawHighlights();
	}

	/** The bookmarks on the page on screen. */
	private pageMarks(): Bookmark[] {
		const cfi = this.core?.progress?.cfi;
		const page = cfi ? pageBounds(cfi) : null;
		if (!page) return [];
		return this.bookmarks.filter((b) => onPage(b.cfi, page.start, page.end));
	}

	/** The button and the ribbon show whether this page has a bookmark. */
	private markPage(): void {
		const on = this.pageMarks().length > 0;
		const b = this.bookmarkEl;
		if (b) {
			b.toggleClass("is-marked", on);
			b.setAttribute("aria-label", on ? "Убрать закладку" : "Закладка");
			b.setAttribute("aria-pressed", String(on));
		}
		this.ribbonEl?.toggleClass("is-shown", on);
	}

	/** «Закладка»: on this page, or off it if it has one. */
	async toggleBookmark(): Promise<void> {
		const core = this.core;
		if (!core) return;
		const card = this.card;
		if (!card) {
			new Notice("Читальня: у книги нет карточки, закладке негде храниться. Заполни данные: ⋮ → «Данные книги».", 8000);
			return;
		}
		const p = core.progress;
		const page = p?.cfi ? pageBounds(p.cfi) : null;
		if (!p || !page) return;
		const here = this.pageMarks();
		if (here.length) {
			await this.removeBookmarks(here.map((b) => b.cfi)).catch((e) => this.bookmarkFailed(e, true));
			return;
		}
		const b: Bookmark = { cfi: page.start, label: this.placeLabel(p), excerpt: excerptOf(core.pageText()) };
		// The ribbon shows at once; the card is written right after
		this.bookmarks = [...this.bookmarks, b];
		this.markPage();
		try {
			await this.plugin.cards.addBookmark(card, this.fingerprint, b);
		} catch (e) {
			this.bookmarkFailed(e);
		}
		if (this.card === card) await this.loadMarks();
	}

	private async removeBookmarks(places: string[]): Promise<void> {
		const card = this.card;
		if (!card) return;
		const gone = new Set(places);
		this.bookmarks = this.bookmarks.filter((b) => !gone.has(b.cfi));
		this.markPage();
		try {
			await this.plugin.cards.removeBookmarks(card, places);
		} finally {
			if (this.card === card) await this.loadMarks();
		}
	}

	private bookmarkFailed(e: unknown, removing = false): void {
		console.error("[ars-reader] bookmark", e);
		const what = removing ? "закладка осталась в карточке" : "закладка не записалась в карточку";
		new Notice(`Читальня: ${what}. ${e instanceof Error ? e.message : ""}`, 8000);
	}

	/** «Глава 3 · 42%»; a PDF or a comic has pages: «Глава 3 · стр. 12». */
	private placeLabel(p: Progress): string {
		const chapter = p.tocItem?.label ?? "";
		const place = this.core?.isFixedLayout && p.section ? `стр. ${p.section.current + 1}` : `${Math.round((p.fraction ?? 0) * 100)}%`;
		return bookmarkLabel(chapter, place);
	}

	// ── highlights ──

	/** The book draws the card's highlights; a note adds a dot after the words. */
	private drawHighlights(): void {
		this.core?.setMarks(this.highlights.map((h) => ({ cfi: h.cfi, color: cssOf(h.color), note: !!h.note })));
	}

	private onSelection(sel: TextSelection | null): void {
		this.selection = sel;
		if (sel) this.showSelBar();
		else this.hideSelBar();
	}

	/** Under selected text: the colours, «Заметка», «Копировать». */
	private showSelBar(): void {
		if (this.selBar) return;
		const bar = this.stageEl.createDiv({ cls: "ars-reader-selbar", attr: { role: "toolbar", "aria-label": "Выделенный текст" } });
		// A finger on the bar must not take the selection away
		bar.addEventListener("pointerdown", (e) => e.preventDefault());
		bar.addEventListener("mousedown", (e) => e.preventDefault());
		this.swatches(bar, null, (c) => void this.highlightSelection(c));
		bar.createDiv({ cls: "ars-reader-selbar-sep" });
		this.barButton(bar, "message-square", "Заметка", () => void this.highlightSelection(DEFAULT_COLOR, true));
		this.barButton(bar, "copy", "Копировать", () => void this.copyText(this.selection?.text ?? ""));
		this.selBar = bar;
	}

	private hideSelBar(): void {
		this.selBar?.remove();
		this.selBar = null;
	}

	private swatches(parent: HTMLElement, current: ColorName | null, pick: (c: ColorName) => void): void {
		for (const c of COLORS) {
			const b = parent.createEl("button", {
				cls: `ars-reader-swatch${current === c.name ? " is-current" : ""}`,
				attr: { type: "button", "aria-label": `Цвет: ${c.name}`, "data-color": c.name },
			});
			b.style.setProperty("--ars-reader-swatch", c.css);
			b.addEventListener("click", () => pick(c.name));
		}
	}

	private barButton(parent: HTMLElement, icon: string, label: string, run: () => void, cls = ""): HTMLElement {
		const b = parent.createEl("button", { cls: `ars-reader-selbar-button${cls}`, attr: { type: "button", "aria-label": label } });
		setIcon(b.createSpan({ cls: "ars-reader-selbar-icon" }), this.plugin.icon([icon, "pencil"]));
		b.createSpan({ cls: "ars-reader-selbar-text", text: label });
		b.addEventListener("click", run);
		return b;
	}

	private async copyText(text: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			new Notice("Скопировано", 1500);
		} catch {
			new Notice("Читальня: скопировать не вышло.", 4000);
		}
	}

	/** The selected words become a highlight of this colour; with `note`, the note opens at once. */
	private async highlightSelection(color: ColorName, note = false): Promise<void> {
		const sel = this.selection;
		const core = this.core;
		const card = this.card;
		if (!sel || !core) return;
		if (!card) {
			new Notice("Читальня: у книги нет карточки, выделению негде храниться. Заполни данные: ⋮ → «Данные книги».", 8000);
			return;
		}
		const p = core.progress;
		const h: Highlight = { cfi: sel.cfi, color, text: sel.text, note: "", label: p ? this.placeLabel(p) : "" };
		core.clearSelection();
		this.selection = null;
		this.hideSelBar();
		// The colour shows at once; the card is written right after
		this.highlights = [...this.highlights, h];
		this.drawHighlights();
		try {
			await this.plugin.cards.addHighlight(card, this.fingerprint, h);
		} catch (e) {
			this.highlightFailed(e);
		}
		if (this.card === card) await this.loadMarks();
		if (note) this.editNote(h.cfi);
	}

	/** A tap on a highlight: its words, its note, the colours, and what to do with it. */
	private openHighlight(cfi: string): void {
		const h = this.highlights.find((x) => x.cfi === cfi);
		if (!h) return;
		this.hideNote();
		const layer = this.stageEl.createDiv({ cls: "ars-reader-note-layer" });
		layer.addEventListener("click", (e) => {
			if (e.target === layer) this.hideNote();
		});
		const card = layer.createDiv({ cls: "ars-reader-note ars-reader-hl", attr: { role: "dialog", "aria-label": "Выделение" } });
		card.style.setProperty("--ars-reader-swatch", cssOf(h.color));
		const head = card.createDiv({ cls: "ars-reader-note-head" });
		head.createSpan({ cls: "ars-reader-note-title", text: h.label || "Выделение" });
		const close = head.createEl("button", { cls: "clickable-icon ars-reader-note-close", attr: { type: "button", "aria-label": "Закрыть" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.hideNote());
		const body = card.createDiv({ cls: "ars-reader-note-body" });
		body.createDiv({ cls: "ars-reader-hl-quote", text: h.text });
		if (h.note) body.createDiv({ cls: "ars-reader-hl-text", text: h.note });
		const tools = card.createDiv({ cls: "ars-reader-hl-tools" });
		this.swatches(tools, h.color, (c) => {
			this.hideNote();
			void this.changeHighlight(cfi, { color: c });
		});
		tools.createDiv({ cls: "ars-reader-selbar-sep" });
		this.barButton(tools, "message-square", h.note ? "Изменить заметку" : "Заметка", () => {
			this.hideNote();
			this.editNote(cfi);
		});
		this.barButton(tools, "copy", "Копировать", () => void this.copyText(h.text));
		this.barButton(tools, "trash-2", "Удалить", () => {
			this.hideNote();
			void this.removeHighlight(cfi).catch((e) => this.highlightFailed(e, true));
		}, " is-danger");
		this.noteEl = layer;
	}

	/** «Заметка»: your words beside the highlight. */
	private editNote(cfi: string): void {
		const h = this.highlights.find((x) => x.cfi === cfi);
		if (!h) return;
		new HighlightNoteModal(this.app, {
			quote: h.text,
			note: h.note,
			save: (note) => this.changeHighlight(cfi, { note }, true),
		}).open();
	}

	private async changeHighlight(cfi: string, change: Partial<Pick<Highlight, "color" | "note">>, loud = false): Promise<void> {
		const card = this.card;
		if (!card) return;
		this.highlights = this.highlights.map((h) => (h.cfi === cfi ? { ...h, ...change } : h));
		this.drawHighlights();
		try {
			await this.plugin.cards.changeHighlight(card, this.fingerprint, cfi, change);
		} catch (e) {
			if (loud) throw e;
			this.highlightFailed(e);
		} finally {
			if (this.card === card) await this.loadMarks();
		}
	}

	/** Away with a highlight; one with a note asks first, the note would go with it. */
	private async removeHighlight(cfi: string): Promise<void> {
		const card = this.card;
		const h = this.highlights.find((x) => x.cfi === cfi);
		if (!card || !h) return;
		const remove = async () => {
			this.highlights = this.highlights.filter((x) => x.cfi !== cfi);
			this.drawHighlights();
			try {
				await this.plugin.cards.removeHighlights(card, [cfi]);
			} finally {
				if (this.card === card) await this.loadMarks();
			}
		};
		if (!h.note) return remove();
		await new Promise<void>((resolve) => {
			new ConfirmModal(this.app, {
				title: "Удалить выделение",
				cta: "Удалить",
				working: "Удаляю…",
				warning: true,
				body: (el) => {
					el.createEl("p", { text: "Выделение уйдёт из книги и из карточки, а с ним и заметка:" });
					el.createEl("p", { cls: "ars-reader-muted", text: h.note });
				},
				run: remove,
				onClose: resolve,
			}).open();
		});
	}

	private highlightFailed(e: unknown, removing = false): void {
		console.error("[ars-reader] highlight", e);
		const what = removing ? "выделение осталось в карточке" : "выделение не записалось в карточку";
		new Notice(`Читальня: ${what}. ${e instanceof Error ? e.message : ""}`, 8000);
	}

	/** Read past a chapter: the furthest place is beyond its end. Skeleton: written under its heading. */
	private async chapterMarks(): Promise<Map<TOCItem, ChapterMark>> {
		const marks = new Map<TOCItem, ChapterMark>();
		const core = this.core;
		if (!core || !this.chapters.length) return marks;
		const fractions = core.view.getSectionFractions();
		const starts = this.chapters.map((c) => {
			try {
				const r = core.view.resolveNavigation(c.href);
				const at = r && typeof r.index === "number" ? fractions[r.index] : undefined;
				return at === undefined ? undefined : Math.round(at * 100);
			} catch {
				return undefined;
			}
		});
		const skeleton = this.outline ? await this.plugin.outlines.skeleton(this.outline, this.labels).catch(() => null) : null;
		const done = !!this.card && this.plugin.cards.status(this.card) === STATUS.done;
		this.chapters.forEach((c, k) => {
			const next = starts.slice(k + 1).find((s) => s !== undefined);
			const passed = done
				|| (this.chapter !== null && k < this.chapter)
				|| (next !== undefined ? this.furthest >= next && next > (starts[k] ?? -1) : this.furthest >= 100);
			marks.set(c.item, { passed, skeleton: skeleton ? skeleton[k] ?? false : null });
		});
		return marks;
	}

	openAppearance(): void {
		new AppearanceModal(this.app, this.plugin).open();
	}

	/**
	 * The outline of this book: made on first use with a heading per chapter. Beside the book on a
	 * wide screen, a tab on a narrow one. `start`: an empty bullet in chapter k, ready to type.
	 */
	async openOutline(k: number | null = this.chapter, start = false): Promise<void> {
		const card = this.card;
		if (!card) {
			new Notice("Читальня: у книги нет карточки, конспекту не к чему привязаться.");
			return;
		}
		await this.save();
		try {
			this.outline ??= await this.plugin.outlines.ensure(card, this.labels);
			const view = await this.plugin.outlines.show(this.outline, this.leaf);
			if (!view || k === null) return;
			if (start) this.plugin.outlines.startChapter(view, this.labels, k);
			else this.plugin.outlines.scrollToChapter(view, this.labels, k);
			this.pendingFollow = false;
		} catch (e) {
			console.error("[ars-reader] outline", e);
			new Notice(`Читальня: конспект не открылся. ${e instanceof Error ? e.message : ""}`, 8000);
		}
	}

	/** «+»: a thought to the end of this chapter's branch in the outline; the outline is made if needed. */
	openThought(): void {
		const card = this.card;
		if (!card) {
			new Notice("Читальня: у книги нет карточки, мысль некуда записать.");
			return;
		}
		const k = this.chapter;
		const where = k !== null ? this.chapters[k]?.label ?? null : null;
		const labels = this.labels;
		new ThoughtModal(this.app, where, async (items) => {
			try {
				const outlines = this.plugin.outlines;
				const outline = this.outline ?? (await outlines.ensure(card, labels));
				if (this.card === card) this.outline = outline;
				const line = await outlines.addThought(outline, labels, k, items);
				new Notice(where ? `Записала в «${where}»` : "Записала в конспект", 2500);
				outlines.reveal(outline, line);
			} catch (e) {
				console.error("[ars-reader] thought", e);
				new Notice(`Читальня: мысль не записалась. ${e instanceof Error ? e.message : ""}`, 8000);
			}
		}).open();
	}

	/** On iPad and desktop the card opens beside the book; a second tap goes back to the same pane. */
	async openCard(): Promise<void> {
		const card = this.card;
		if (!card) return;
		await this.save();
		const open = this.app.workspace.getLeavesOfType("markdown")
			.find((l) => (l.view as { file?: TFile | null }).file?.path === card.path);
		if (open) {
			await this.app.workspace.revealLeaf(open);
			return;
		}
		const leaf = Platform.isPhone ? this.app.workspace.getLeaf("tab") : this.app.workspace.getLeaf("split", "vertical");
		await leaf.openFile(card);
	}

	next(): void {
		void this.core?.next();
	}

	prev(): void {
		void this.core?.prev();
	}

	/** This view shows the book whose outline is `file`. */
	isBookOf(file: TFile): boolean {
		return !!this.outline && this.outline.path === file.path;
	}
}
