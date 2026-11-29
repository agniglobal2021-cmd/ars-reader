// The dashboard: Читальня's main screen, over the library's note. Everything on it comes from the
// cards and the reading journal; it is only a window.

import { FileView, Menu, Notice, setIcon, type TFile, type WorkspaceLeaf } from "obsidian";
import { authorKey } from "./authors";
import { formatOf } from "./book-meta";
import { topChapters } from "./chapters";
import { hasName, renamed, toggled } from "./collections";
import { booksText, CollectionBooksModal, openBookCollections, RenameCollectionModal, type PickBook } from "./collections-ui";
import { confirmDeleteBook } from "./delete-book";
import { ConfirmModal } from "./dialogs";
import { MIME } from "./formats";
import { arrange, collectBooks, type Entry } from "./library-data";
import { LibraryUi, type AuthorAction, type CollectionAction, type Point, type UiBook, type UiModel } from "./library-ui";
import type ReaderPlugin from "./main";
import { inFolder } from "./names";
import { openBookFile } from "./open-book";
import { skeletonCount } from "./outline/doc";
import { STATUS, type Status } from "./props";
import { plural, readingStats, type ReadingStats } from "./stats";

export const LIBRARY_VIEW = "ars-library";

/** Icons of the page, with the names older Obsidians know them by. */
const ICONS: Record<string, string[]> = {
	ellipsis: ["ellipsis", "more-horizontal"],
	image: ["image", "file-image"],
	"trash-2": ["trash-2", "trash"],
	pencil: ["pencil", "edit"],
};

/** A book file bigger than this is not opened just for its cover. */
const COVER_MAX_BYTES = 150 * 1024 * 1024;

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export class LibraryView extends FileView {
	navigation = true;
	private ui: LibraryUi | null = null;
	private entries: Entry[] = [];
	private stats: ReadingStats | null = null;
	private timer = 0;
	private ticket = 0;
	private readonly outlineCounts = new Map<string, { mtime: number; done: number; total: number }>();
	private coverBusy = false;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: ReaderPlugin) {
		super(leaf);
	}

	getViewType(): string {
		return LIBRARY_VIEW;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "Библиотека";
	}

	getIcon(): string {
		return this.plugin.icon(["library-big", "library"]);
	}

	canAcceptExtension(): boolean {
		return false;
	}

	async onOpen(): Promise<void> {
		await super.onOpen();
		this.contentEl.empty();
		this.contentEl.addClass("ars-library");
		this.ui = new LibraryUi(this.contentEl, {
			open: (b) => void this.readBook(b),
			menu: (b, at) => this.menu(b, at),
			add: () => this.plugin.library.openAdd(),
			newCollection: () => this.newCollection(),
			collection: (name, what) => this.collectionAction(name, what),
			collectionMenu: (name, at) => this.collectionMenu(name, at),
			authorMenu: (name, at) => this.authorMenu(name, at),
			author: (name, what) => this.authorAction(name, what),
		}, (el, name) => setIcon(el, this.plugin.icon(ICONS[name] ?? [name])));
		const { metadataCache, vault } = this.app;
		this.registerEvent(metadataCache.on("changed", (file) => {
			if (this.matters(file)) this.schedule();
		}));
		this.registerEvent(metadataCache.on("resolved", () => this.schedule()));
		this.registerEvent(vault.on("create", () => this.schedule()));
		this.registerEvent(vault.on("delete", () => this.schedule()));
		this.registerEvent(vault.on("rename", () => this.schedule()));
		this.addAction("plus", "Добавить книгу", () => this.plugin.library.openAdd());
		void this.refresh();
	}

	async onLoadFile(file: TFile): Promise<void> {
		await super.onLoadFile(file);
		void this.refresh();
	}

	async onClose(): Promise<void> {
		window.clearTimeout(this.timer);
		this.ticket++;
		this.ui = null;
		await super.onClose();
	}

	onPaneMenu(menu: Menu, source: string): void {
		menu.addItem((i) => i.setTitle("Добавить книгу").setIcon("plus").onClick(() => this.plugin.library.openAdd()));
		menu.addItem((i) => i.setTitle("Новая коллекция").setIcon(this.plugin.icon(["folder-plus", "plus"])).onClick(() => this.newCollection()));
		menu.addItem((i) => i.setTitle("Обновить").setIcon("refresh-cw").onClick(() => void this.refresh()));
		const file = this.file;
		if (file) {
			menu.addItem((i) => i.setTitle("Открыть как заметку").setIcon("file-text").onClick(() => {
				this.plugin.redirects.showAsIs(this.leaf, file.path);
				void this.leaf.setViewState({ type: "markdown", state: { file: file.path, mode: "source" }, active: true });
			}));
		}
		super.onPaneMenu(menu, source);
	}

	/** A change in a card, an outline or the journal shows on the dashboard. */
	private matters(file: TFile): boolean {
		const { cards, settings } = this.plugin;
		return inFolder(file.path, settings.cardsFolder) || inFolder(file.path, settings.journalFolder)
			|| inFolder(file.path, settings.outlinesFolder) || inFolder(file.path, settings.authorsFolder)
			|| cards.isCard(file) || cards.isOutline(file);
	}

	private schedule(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.refresh(), 300);
	}

	private async refresh(): Promise<void> {
		const ui = this.ui;
		if (!ui) return;
		const ticket = ++this.ticket;
		const { app, plugin } = this;
		const logged = await plugin.journal.all().catch((e) => {
			console.error("[ars-reader] journal", e);
			return [];
		});
		if (ticket !== this.ticket) return;
		// Another spelling of a name is the author of the card it belongs to; the card gives the portrait
		const known = plugin.authors.names();
		const canon = (n: string) => known.get(authorKey(n))?.name ?? n;
		const model = (): UiModel => {
			const m = arrange(this.entries, this.stats);
			for (const a of m.authors) {
				const pic = a.none ? null : known.get(authorKey(a.name))?.portrait;
				a.portrait = pic ? app.vault.getResourcePath(pic) : null;
			}
			return m;
		};
		this.entries = collectBooks(app, plugin.cards, logged, (f) => app.vault.getResourcePath(f), canon);
		ui.update(model());
		const chapters = await this.skeletons();
		if (ticket !== this.ticket || !this.ui) return;
		this.stats = readingStats(this.entries, logged.map((l) => l.session), chapters, new Date());
		ui.update(model());
		void this.fillCovers();
	}

	/** Chapters with a skeleton, over every outline of the library. */
	private async skeletons(): Promise<{ done: number; total: number }> {
		const sum = { done: 0, total: 0 };
		const seen = new Set<string>();
		for (const e of this.entries) {
			const outline = this.plugin.cards.outlineOf(e.card);
			if (!outline || seen.has(outline.path)) continue;
			seen.add(outline.path);
			let c = this.outlineCounts.get(outline.path);
			if (!c || c.mtime !== outline.stat.mtime) {
				try {
					c = { mtime: outline.stat.mtime, ...skeletonCount(await this.app.vault.cachedRead(outline)) };
					this.outlineCounts.set(outline.path, c);
				} catch {
					continue;
				}
			}
			sum.done += c.done;
			sum.total += c.total;
		}
		return sum;
	}

	private entry(b: UiBook): Entry | undefined {
		return this.entries.find((e) => e.id === b.id);
	}

	/**
	 * The book of a cover, in this pane. Not «open»: Obsidian calls a view's open() to put it on
	 * screen, and a method of that name here took its place — the dashboard stayed blank.
	 */
	private async readBook(b: UiBook): Promise<void> {
		const e = this.entry(b);
		if (!e) return;
		if (!e.book) {
			new Notice(`Читальня: у карточки «${e.card.basename}» нет файла книги. Ссылка на него — в свойстве «Файл».`, 8000);
			return;
		}
		await this.plugin.openBook(e.book, this.leaf);
	}

	private menu(b: UiBook, at: { x: number; y: number }): void {
		const e = this.entry(b);
		if (!e) return;
		const m = new Menu();
		m.addItem((i) => i.setTitle(e.status === "читаю" ? "Продолжить" : "Читать").setIcon("book-open")
			.setDisabled(!e.book).onClick(() => void this.readBook(b)));
		m.addItem((i) => i.setTitle("Данные книги").setIcon("pencil")
			.onClick(() => void this.plugin.library.openEdit(e.card, (c, f) => this.plugin.cardChanged(c, f.title))));
		m.addItem((i) => i.setTitle("Конспект").setIcon(this.plugin.icon(["notebook-pen", "file-pen-line", "file-edit", "pencil"]))
			.onClick(() => void this.openOutline(e)));
		m.addItem((i) => i.setTitle("Карточка книги").setIcon("file-text")
			.onClick(() => void this.app.workspace.getLeaf("tab").openFile(e.card)));
		// The author's folder; a book by several authors offers each of them
		const here = this.ui?.filter;
		const authors = e.authors.filter((a) => !(here?.kind === "author" && authorKey(here.name) === authorKey(a)));
		for (const a of authors.slice(0, 4)) {
			m.addItem((i) => i.setTitle(e.authors.length > 1 ? `Книги: ${a}` : "Все книги автора").setIcon(this.plugin.icon(["user-round", "user"]))
				.onClick(() => this.ui?.showAuthor(a)));
		}
		// Among the authors, a book is its author's face: the portrait is set from it too
		if (here?.kind === "authors" || here?.kind === "author") {
			for (const a of e.authors.slice(0, 4)) {
				m.addItem((i) => i.setTitle(e.authors.length > 1 ? `Портрет: ${a}…` : "Портрет автора…").setIcon(this.plugin.icon(ICONS.image))
					.onClick(() => this.pickPortrait(a)));
			}
		}
		m.addSeparator();
		const shelves: [Status, string][] = [[STATUS.reading, "Читаю"], [STATUS.new, "Не начал"], [STATUS.done, "Дочитал"]];
		for (const [s, title] of shelves) {
			m.addItem((i) => i.setTitle(`Полка «${title}»`).setChecked(e.status === s)
				.onClick(() => void this.plugin.cards.setStatus(e.card, s).catch((err) => {
					console.error("[ars-reader] shelf", err);
					new Notice("Читальня: полка не поменялась.");
				})));
		}
		m.addSeparator();
		m.addItem((i) => i.setTitle("В коллекцию…").setIcon(this.plugin.icon(["folder-plus", "plus"]))
			.onClick(() => openBookCollections(this.app, this.plugin.cards, e.card, e.card.basename)));
		const f = this.ui?.filter;
		if (f?.kind === "collection" && hasName(e.collections, f.name)) {
			m.addItem((i) => i.setTitle(`Убрать из «${f.name}»`).setIcon(this.plugin.icon(["folder-minus", "minus"]))
				.onClick(() => void this.takeOut(e, f.name)));
		}
		if (!e.coverFile && e.book) {
			m.addItem((i) => i.setTitle("Обложка из книги").setIcon("image").onClick(() => void this.coverFor(e, true)));
		}
		m.addSeparator();
		m.addItem((i) => i.setTitle("Удалить книгу…").setIcon(this.plugin.icon(ICONS["trash-2"])).setWarning(true)
			.onClick(() => confirmDeleteBook(this.plugin, e.card)));
		m.showAtPosition(at);
	}

	// ── collections ──

	/** The library's books for a checklist, by title. */
	private pickBooks(): PickBook[] {
		return [...this.entries]
			.sort((a, b) => a.title.localeCompare(b.title, "ru"))
			.map((e) => ({ id: e.id, title: e.title, author: e.author, cover: e.cover, collections: e.collections }));
	}

	/** «＋ Коллекция»: a name and the books for it; then its page. */
	private newCollection(): void {
		new CollectionBooksModal(this.app, {
			name: "",
			names: this.plugin.cards.collections(),
			books: this.pickBooks(),
			save: async (name, chosen) => {
				await this.putIn(name, chosen, false);
				this.ui?.showCollection(name);
				new Notice(`Читальня: коллекция «${name}» — ${booksText(chosen.size)}.`, 5000);
			},
		}).open();
	}

	/**
	 * The ticked books go into the collection. `exact`: the unticked ones leave it (its own
	 * checklist); otherwise they stay as they are.
	 */
	private async putIn(name: string, chosen: ReadonlySet<string>, exact: boolean): Promise<void> {
		const { cards } = this.plugin;
		for (const e of this.entries) {
			if (!this.app.vault.getFileByPath(e.card.path)) continue;
			const now = cards.collectionsOf(e.card);
			const want = chosen.has(e.id);
			if (hasName(now, name) === want || (!want && !exact)) continue;
			await cards.setCollections(e.card, toggled(now, name, want));
		}
	}

	private async takeOut(e: Entry, name: string): Promise<void> {
		const { cards } = this.plugin;
		try {
			await cards.setCollections(e.card, toggled(cards.collectionsOf(e.card), name, false));
		} catch (err) {
			console.error("[ars-reader] collection", err);
			new Notice("Читальня: книга осталась в коллекции.");
		}
	}

	private collectionAction(name: string, what: CollectionAction): void {
		if (what === "books") this.collectionBooks(name);
		else if (what === "rename") this.renameCollection(name);
		else this.deleteCollection(name);
	}

	/** The collection's checklist: tick to put a book in, untick to take it out. */
	private collectionBooks(name: string): void {
		new CollectionBooksModal(this.app, {
			name,
			names: this.plugin.cards.collections(),
			books: this.pickBooks(),
			save: async (n, chosen) => {
				await this.putIn(n, chosen, true);
				if (!chosen.size && this.ui?.filter.kind === "collection") this.ui.setFilter({ kind: "all" });
			},
		}).open();
	}

	private renameCollection(name: string): void {
		new RenameCollectionModal(this.app, {
			from: name,
			names: this.plugin.cards.collections(),
			submit: async (to) => {
				await this.plugin.cards.editCollection(name, (list) => renamed(list, name, to));
				this.ui?.showCollection(to);
			},
		}).open();
	}

	/** The collection goes from every card; the books stay. */
	private deleteCollection(name: string): void {
		const n = this.plugin.cards.inCollection(name).length;
		new ConfirmModal(this.app, {
			title: "Удалить коллекцию",
			cta: "Удалить коллекцию",
			working: "Удаляю…",
			warning: true,
			body: (el) => {
				el.createEl("p", { text: `Коллекции «${name}» не станет.` });
				el.createEl("p", {
					cls: "ars-reader-muted",
					text: `Книги останутся в библиотеке: у ${n} ${plural(n, "карточки", "карточек", "карточек")} уйдёт только эта коллекция.`,
				});
			},
			run: async () => {
				await this.plugin.cards.editCollection(name, (list) => toggled(list, name, false));
				if (this.ui?.filter.kind === "collection") this.ui.setFilter({ kind: "all" });
			},
		}).open();
	}

	/** A long press on a collection's chip, «⋯» by its row. */
	private collectionMenu(name: string, at: Point): void {
		const ui = this.ui;
		const m = new Menu();
		if (!(ui?.filter.kind === "collection" && ui.filter.name === name)) {
			m.addItem((i) => i.setTitle("Открыть").setIcon(this.plugin.icon(["folder-open", "folder"]))
				.onClick(() => ui?.setFilter({ kind: "collection", name })));
		}
		m.addItem((i) => i.setTitle("Добавить книги…").setIcon("plus").onClick(() => this.collectionBooks(name)));
		m.addItem((i) => i.setTitle("Переименовать…").setIcon(this.plugin.icon(ICONS.pencil)).onClick(() => this.renameCollection(name)));
		m.addSeparator();
		m.addItem((i) => i.setTitle("Удалить коллекцию…").setIcon(this.plugin.icon(ICONS["trash-2"])).setWarning(true)
			.onClick(() => this.deleteCollection(name)));
		m.showAtPosition(at);
	}

	// ── authors ──

	/** A long press on an author's folder. */
	private authorMenu(name: string, at: Point): void {
		const ui = this.ui;
		const m = new Menu();
		if (!(ui?.filter.kind === "author" && authorKey(ui.filter.name) === authorKey(name))) {
			m.addItem((i) => i.setTitle("Открыть").setIcon(this.plugin.icon(["folder-open", "folder"])).onClick(() => ui?.showAuthor(name)));
		}
		m.addItem((i) => i.setTitle("Портрет…").setIcon(this.plugin.icon(ICONS.image)).onClick(() => this.pickPortrait(name)));
		m.addItem((i) => i.setTitle("Карточка автора").setIcon("file-text").onClick(() => void this.openAuthorCard(name)));
		m.showAtPosition(at);
	}

	private authorAction(name: string, what: AuthorAction): void {
		if (what === "portrait") this.pickPortrait(name);
		else void this.openAuthorCard(name);
	}

	/** A picture from «Фото» or «Файлы» becomes the author's portrait, here and in the author's card. */
	private pickPortrait(name: string): void {
		// In the page, not hidden: some iOS versions do not open the picker for a hidden field
		const input = this.contentEl.createEl("input", { cls: "ars-book-file-input", attr: { type: "file", accept: "image/*", tabindex: "-1", "aria-hidden": "true" } });
		input.addEventListener("change", () => {
			const file = input.files?.[0];
			input.remove();
			if (file) void this.setPortrait(name, file);
		}, { once: true });
		input.click();
		// Closed without a choice: the field goes after a while
		window.setTimeout(() => {
			if (!input.files?.length) input.remove();
		}, 120_000);
	}

	/** The portrait goes to the author's card, made when there is none yet. */
	async setPortrait(name: string, picture: Blob): Promise<void> {
		try {
			const card = await this.plugin.authors.ensure(name);
			await this.plugin.authors.setPortrait(card, picture);
			new Notice(`Читальня: портрет «${card.basename}» на месте — и в библиотеке, и в карточке автора.`, 5000);
			this.schedule();
		} catch (e) {
			console.error("[ars-reader] portrait", e);
			new Notice(`Читальня: портрет не сохранился. ${e instanceof Error ? e.message : ""}`, 8000);
		}
	}

	/** The author's card in a tab; made when there is none yet. */
	private async openAuthorCard(name: string): Promise<void> {
		try {
			const card = await this.plugin.authors.ensure(name);
			await this.app.workspace.getLeaf("tab").openFile(card);
		} catch (e) {
			console.error("[ars-reader] author card", e);
			new Notice(`Читальня: карточка автора не открылась. ${e instanceof Error ? e.message : ""}`, 8000);
		}
	}

	/** The book's outline in a tab; a book without one gets it now, with its chapters. */
	private async openOutline(e: Entry): Promise<void> {
		const { cards, outlines } = this.plugin;
		let outline = cards.outlineOf(e.card);
		if (!outline) {
			if (!e.book) {
				new Notice("Читальня: конспект делается по оглавлению книги, а файла книги нет.", 8000);
				return;
			}
			let labels: string[] = [];
			const book = await this.read(e.book).catch(() => null);
			if (book) {
				labels = topChapters(book.toc, { title: e.title }).map((c) => c.label);
				(book as { destroy?: () => void }).destroy?.();
			}
			outline = await outlines.ensure(e.card, labels);
		}
		await this.app.workspace.getLeaf("tab").openFile(outline);
	}

	private async read(file: TFile) {
		const bytes = await this.app.vault.readBinary(file);
		return openBookFile(new File([bytes], file.name, { type: MIME[formatOf(file.name)] ?? "" }));
	}

	/** Old cards without a cover get the picture from their book, one at a time, once per run. */
	private async fillCovers(): Promise<void> {
		if (this.coverBusy) return;
		this.coverBusy = true;
		try {
			for (const e of [...this.entries]) {
				if (!this.ui || !this.containerEl.isShown()) break;
				if (e.coverFile || !e.book || this.plugin.coverTried.has(e.card.path)) continue;
				this.plugin.coverTried.add(e.card.path);
				await this.coverFor(e, false);
				await sleep(300);
			}
		} finally {
			this.coverBusy = false;
		}
	}

	private async coverFor(e: Entry, loud: boolean): Promise<void> {
		if (!e.book) return;
		if (e.book.stat.size > COVER_MAX_BYTES) {
			if (loud) new Notice("Читальня: книга слишком большая, чтобы достать обложку здесь. Она возьмётся, когда книга откроется.", 8000);
			return;
		}
		let book: { destroy?: () => void } | null = null;
		try {
			const b = await this.read(e.book);
			book = b as { destroy?: () => void };
			await this.plugin.library.coverFromBook(e.card, b);
			if (loud && !this.plugin.cards.cover(e.card)) new Notice("Читальня: в книге нет обложки.", 6000);
		} catch (err) {
			console.warn("[ars-reader] cover", e.book.path, err);
			if (loud) new Notice("Читальня: обложку достать не вышло.", 6000);
		} finally {
			book?.destroy?.();
		}
	}
}
