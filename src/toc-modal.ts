import { Modal, Notice, setIcon, type App } from "obsidian";
import type { TOCItem } from "../vendor/foliate-js/view.js";
import type { Bookmark } from "./bookmarks";
import { cssOf, type Highlight } from "./highlights";

/** What the reader knows about a top-level chapter. `skeleton` is null when the book has no outline. */
export interface ChapterMark {
	passed: boolean;
	skeleton: boolean | null;
}

/** The book's bookmarks, as the reader has them. */
export interface BookmarkSource {
	/** In the order of the book. */
	list(): Bookmark[];
	/** The bookmarks on the page on screen. */
	here(): ReadonlySet<string>;
	go(cfi: string): void;
	remove(cfi: string): Promise<void>;
	/** A book without a card has nowhere to keep them. */
	available: boolean;
}

/** The book's highlights, as the reader has them. */
export interface HighlightSource {
	/** In the order of the book. */
	list(): Highlight[];
	go(cfi: string): void;
	remove(cfi: string): Promise<void>;
	/** A book without a card has nowhere to keep them; a PDF or a comic has no words to colour. */
	available: boolean;
}

export type TocTab = "toc" | "bookmarks" | "highlights";

export interface TocOptions {
	toc: TOCItem[];
	current: string | undefined;
	go(href: string): void;
	marks?: Map<TOCItem, ChapterMark>;
	bookmarks?: BookmarkSource;
	highlights?: HighlightSource;
	tab?: TocTab;
}

/**
 * Table of contents, and the bookmarks beside it. The chapter you are in is marked and scrolled into
 * view; chapters you have read past get a check, and with an outline also whether their skeleton is
 * written.
 */
export class TocModal extends Modal {
	private tab: TocTab;

	constructor(app: App, private readonly opts: TocOptions) {
		super(app);
		this.tab = opts.bookmarks ? opts.tab ?? "toc" : "toc";
	}

	onOpen(): void {
		this.modalEl.addClass("ars-reader-modal", "ars-reader-toc-modal");
		this.render();
	}

	private render(): void {
		this.titleEl.empty();
		this.contentEl.empty();
		if (this.opts.bookmarks) this.renderTabs(this.opts.bookmarks);
		else this.titleEl.setText("Оглавление");
		if (this.tab === "bookmarks" && this.opts.bookmarks) this.renderBookmarks(this.opts.bookmarks);
		else if (this.tab === "highlights" && this.opts.highlights) this.renderHighlights(this.opts.highlights);
		else this.renderToc();
	}

	private renderTabs(source: BookmarkSource): void {
		const bar = this.titleEl.createDiv({ cls: "ars-reader-segmented ars-reader-tabs", attr: { role: "tablist" } });
		const count = source.available ? source.list().length : 0;
		const tab = (id: TocTab, label: string, n?: number) => {
			const b = bar.createEl("button", { cls: `ars-reader-tab${this.tab === id ? " is-active" : ""}`, attr: { type: "button", role: "tab", "aria-selected": String(this.tab === id) } });
			b.dataset.tab = id;
			b.createSpan({ text: label });
			if (n) b.createSpan({ cls: "ars-reader-tab-count", text: String(n) });
			b.addEventListener("click", () => {
				if (this.tab === id) return;
				this.tab = id;
				this.render();
			});
		};
		tab("toc", "Оглавление");
		tab("bookmarks", "Закладки", count);
		const hl = this.opts.highlights;
		if (hl) tab("highlights", "Выделения", hl.available ? hl.list().length : 0);
	}

	private renderToc(): void {
		const { toc, current, go } = this.opts;
		const marks = this.opts.marks ?? new Map<TOCItem, ChapterMark>();
		if (!toc.length) {
			this.contentEl.createEl("p", { text: "В этой книге нет оглавления.", cls: "ars-reader-muted" });
			return;
		}
		let currentEl: HTMLElement | null = null;
		const render = (items: TOCItem[], parent: HTMLElement, depth: number) => {
			const list = parent.createEl("ul", { cls: "ars-reader-toc" });
			for (const item of items) {
				const li = list.createEl("li");
				const label = item.label?.trim() || "Без названия";
				const row = li.createEl("button", { cls: "ars-reader-toc-item" });
				row.createSpan({ cls: "ars-reader-toc-label", text: label });
				row.style.setProperty("--ars-reader-toc-depth", String(depth));
				const mark = marks.get(item);
				if (mark) this.renderMark(row, mark);
				if (item.href && item.href === current) {
					row.addClass("is-current");
					currentEl = row;
				}
				if (item.href) {
					row.addEventListener("click", () => {
						this.close();
						go(item.href);
					});
				} else row.disabled = true;
				if (item.subitems?.length) render(item.subitems, li, depth + 1);
			}
		};
		render(toc, this.contentEl, 0);
		window.setTimeout(() => (currentEl as HTMLElement | null)?.scrollIntoView({ block: "center" }), 0);
	}

	private renderMark(row: HTMLElement, mark: ChapterMark): void {
		if (mark.passed) row.addClass("is-passed");
		const parts: string[] = [];
		let cls = "";
		if (mark.skeleton === true) parts.push("скелет");
		else if (mark.skeleton === false && mark.passed) {
			parts.push("без скелета");
			cls = "is-missing";
		}
		if (mark.passed) row.prepend(createSpan({ cls: "ars-reader-toc-check", text: "✓", attr: { "aria-label": "пройдена" } }));
		if (parts.length) row.createSpan({ cls: `ars-reader-toc-mark ${cls}`.trim(), text: parts.join(" · ") });
	}

	private renderBookmarks(source: BookmarkSource): void {
		const el = this.contentEl;
		if (!source.available) {
			el.createEl("p", { cls: "ars-reader-muted", text: "Закладки хранятся в карточке книги, а у этой книги её нет. Заполни данные: ⋮ → «Данные книги»." });
			return;
		}
		const list = source.list();
		if (!list.length) {
			el.createEl("p", { cls: "ars-reader-muted ars-reader-bm-empty", text: "Закладок пока нет. Открой страницу, которую хочешь запомнить, и нажми кнопку «Закладка» вверху." });
			return;
		}
		const here = source.here();
		const ul = el.createEl("ul", { cls: "ars-reader-bookmarks" });
		let currentEl: HTMLElement | null = null;
		for (const b of list) {
			const li = ul.createEl("li", { cls: `ars-reader-bm${here.has(b.cfi) ? " is-current" : ""}` });
			if (here.has(b.cfi)) currentEl ??= li;
			const go = li.createEl("button", { cls: "ars-reader-bm-go", attr: { type: "button" } });
			go.createSpan({ cls: "ars-reader-bm-label", text: b.label || "Закладка" });
			if (b.excerpt) go.createSpan({ cls: "ars-reader-bm-excerpt", text: `«${b.excerpt}»` });
			go.addEventListener("click", () => {
				this.close();
				source.go(b.cfi);
			});
			const del = li.createEl("button", { cls: "clickable-icon ars-reader-bm-remove", attr: { type: "button", "aria-label": "Убрать закладку" } });
			setIcon(del, "x");
			del.addEventListener("click", async () => {
				del.disabled = true;
				try {
					await source.remove(b.cfi);
				} catch (e) {
					console.error("[ars-reader] bookmark", e);
					new Notice(`Читальня: закладка осталась. ${e instanceof Error ? e.message : ""}`, 8000);
				}
				this.render();
			});
		}
		el.createEl("p", { cls: "ars-reader-muted ars-reader-bm-where", text: "Закладки лежат в карточке книги, в разделе «Закладки»: там их можно переименовать." });
		window.setTimeout(() => (currentEl as HTMLElement | null)?.scrollIntoView({ block: "center" }), 0);
	}

	private renderHighlights(source: HighlightSource): void {
		const el = this.contentEl;
		if (!source.available) {
			el.createEl("p", { cls: "ars-reader-muted", text: "Выделять можно текст книги с карточкой: в EPUB, FB2, MOBI и AZW3. У PDF и комиксов страницы — картинки." });
			return;
		}
		const list = source.list();
		if (!list.length) {
			el.createEl("p", { cls: "ars-reader-muted ars-reader-hl-empty", text: "Выделений пока нет. Выдели слова в книге и выбери цвет на панели внизу." });
			return;
		}
		const ul = el.createEl("ul", { cls: "ars-reader-bookmarks ars-reader-highlights" });
		for (const h of list) {
			const li = ul.createEl("li", { cls: "ars-reader-bm ars-reader-hl-item" });
			li.style.setProperty("--ars-reader-swatch", cssOf(h.color));
			const go = li.createEl("button", { cls: "ars-reader-bm-go", attr: { type: "button" } });
			go.createSpan({ cls: "ars-reader-hl-item-quote", text: h.text });
			if (h.note) go.createSpan({ cls: "ars-reader-hl-item-note", text: h.note });
			go.createSpan({ cls: "ars-reader-bm-excerpt", text: h.label });
			go.addEventListener("click", () => {
				this.close();
				source.go(h.cfi);
			});
			const del = li.createEl("button", { cls: "clickable-icon ars-reader-bm-remove", attr: { type: "button", "aria-label": "Удалить выделение" } });
			setIcon(del, "x");
			del.addEventListener("click", async () => {
				del.disabled = true;
				try {
					await source.remove(h.cfi);
				} catch (e) {
					console.error("[ars-reader] highlight", e);
					new Notice(`Читальня: выделение осталось. ${e instanceof Error ? e.message : ""}`, 8000);
				}
				this.render();
			});
		}
		el.createEl("p", { cls: "ars-reader-muted ars-reader-bm-where", text: "Выделения лежат в карточке книги, в разделе «Выделения», вместе с заметками." });
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
