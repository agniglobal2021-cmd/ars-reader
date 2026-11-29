// The dialogs of collections: a book's collections, a collection's books, a new name.

import { Modal, Platform, type App, type TFile } from "obsidian";
import type { Cards } from "./card";
import { canonical, cleanName, hasName, sameName, toggled } from "./collections";
import { norm } from "./library-ui";
import { plural } from "./stats";

/** A book in a checklist. */
export interface PickBook {
	/** The card's path. */
	id: string;
	title: string;
	author: string;
	cover: string | null;
	collections: string[];
}

export const booksText = (n: number) => `${n} ${plural(n, "книга", "книги", "книг")}`;

function setup(modal: Modal, title: string, ...cls: string[]): void {
	modal.modalEl.addClass("ars-reader-modal", "ars-coll-modal", ...cls);
	if (Platform.isPhone) modal.modalEl.addClass("is-phone");
	modal.titleEl.setText(title);
}

function textInput(parent: HTMLElement, placeholder: string, label: string): HTMLInputElement {
	return parent.createEl("input", {
		attr: { type: "text", placeholder, "aria-label": label, autocomplete: "off", autocapitalize: "sentences", spellcheck: "false", enterkeyhint: "done" },
	});
}

function onEnter(input: HTMLInputElement, run: () => void): void {
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter" && !e.isComposing) {
			e.preventDefault();
			run();
		}
	});
}

const message = (e: unknown) => `Не сохранилось: ${e instanceof Error ? e.message : String(e)}`;

/** A small cover for a row: the picture, or the first letter of the title. */
function thumb(b: PickBook): HTMLElement {
	const drawn = () => {
		const d = document.createElement("div");
		d.className = "ars-coll-thumb is-drawn";
		d.textContent = (b.title.trim()[0] ?? "?").toUpperCase();
		return d;
	};
	if (!b.cover) return drawn();
	const img = document.createElement("img");
	img.className = "ars-coll-thumb";
	img.alt = "";
	img.loading = "lazy";
	img.addEventListener("error", () => img.replaceWith(drawn()), { once: true });
	img.src = b.cover;
	return img;
}

// ── a book's collections ──

export interface BookCollectionsOptions {
	/** «Автор — Название», above the list. */
	book: string;
	/** Every collection of the library, with its number of books. */
	all: { name: string; count: number }[];
	/** The book's collections now. */
	chosen: string[];
	/** Writes the book's collections; called on every tap. */
	save(next: string[]): Promise<void>;
}

/** «В коллекцию…»: each collection a tap away; a new one by its name. Every tap is written at once. */
export class BookCollectionsModal extends Modal {
	private chosen: string[];
	private readonly all: { name: string; count: number }[];
	private queue: Promise<void> = Promise.resolve();
	private listEl!: HTMLElement;
	private errorEl!: HTMLElement;

	constructor(app: App, private readonly opts: BookCollectionsOptions) {
		super(app);
		this.chosen = [...opts.chosen];
		this.all = opts.all.map((a) => ({ ...a }));
		for (const c of opts.chosen) if (!this.all.some((a) => sameName(a.name, c))) this.all.push({ name: c, count: 1 });
	}

	onOpen(): void {
		setup(this, "Коллекции");
		const c = this.contentEl;
		c.createDiv({ cls: "ars-coll-sub", text: `«${this.opts.book}»` });
		this.listEl = c.createDiv({ cls: "ars-coll-list", attr: { role: "group", "aria-label": "Коллекции книги" } });
		const add = c.createDiv({ cls: "ars-coll-new" });
		const input = textInput(add, "Новая коллекция", "Новая коллекция");
		const make = add.createEl("button", { text: "Создать", attr: { type: "button" } });
		const create = () => {
			const typed = cleanName(input.value);
			if (!typed) return;
			const name = canonical(typed, this.all.map((a) => a.name));
			if (!this.all.some((a) => a.name === name)) this.all.push({ name, count: 0 });
			input.value = "";
			this.set(name, true);
		};
		make.addEventListener("click", create);
		onEnter(input, create);
		this.errorEl = c.createDiv({ cls: "ars-dialog-error" });
		this.errorEl.hide();
		const buttons = c.createDiv({ cls: "ars-dialog-buttons" });
		const done = buttons.createEl("button", { cls: "mod-cta", text: "Готово", attr: { type: "button" } });
		done.addEventListener("click", () => this.close());
		this.render();
	}

	private render(): void {
		const box = this.listEl;
		box.empty();
		if (!this.all.length) {
			box.createDiv({ cls: "ars-reader-muted ars-coll-empty", text: "Коллекций пока нет. Назови первую ниже — книга сразу в неё попадёт." });
			return;
		}
		for (const { name, count } of this.all) {
			const on = hasName(this.chosen, name);
			const was = hasName(this.opts.chosen, name);
			const row = box.createEl("label", { cls: `ars-coll-row${on ? " is-on" : ""}` });
			const cb = row.createEl("input", { attr: { type: "checkbox" } });
			cb.checked = on;
			row.createSpan({ cls: "ars-coll-name", text: name });
			const n = count + (on && !was ? 1 : 0) - (!on && was ? 1 : 0);
			if (n > 0) row.createSpan({ cls: "ars-coll-count", text: booksText(n) });
			cb.addEventListener("change", () => this.set(name, cb.checked));
		}
	}

	/** One tap: the list changes now, the card a moment later, in the order of the taps. */
	private set(name: string, on: boolean): void {
		this.chosen = toggled(this.chosen, name, on);
		this.render();
		const next = [...this.chosen];
		this.queue = this.queue
			.then(() => this.opts.save(next))
			.then(() => this.errorEl.hide())
			.catch((e) => {
				console.error("[ars-reader] collections", e);
				this.errorEl.setText(message(e));
				this.errorEl.show();
			});
	}
}

// ── a collection's books ──

export interface CollectionBooksOptions {
	/** The collection; empty for a new one. */
	name: string;
	/** Every collection of the library: a new name that is taken joins that collection. */
	names: string[];
	books: PickBook[];
	/** Writes: the collection's name, the books ticked. */
	save(name: string, chosen: ReadonlySet<string>): Promise<void>;
}

/** A checklist of the library's books: «Новая коллекция» with a name, or the books of one. */
export class CollectionBooksModal extends Modal {
	private readonly chosen: Set<string>;
	private readonly isNew: boolean;
	private busy = false;
	private query = "";
	private els!: { name: HTMLInputElement | null; list: HTMLElement; hint: HTMLElement; save: HTMLButtonElement; error: HTMLElement };

	constructor(app: App, private readonly opts: CollectionBooksOptions) {
		super(app);
		this.isNew = !opts.name;
		this.chosen = new Set(opts.name ? opts.books.filter((b) => hasName(b.collections, opts.name)).map((b) => b.id) : []);
	}

	onOpen(): void {
		setup(this, this.isNew ? "Новая коллекция" : "Книги коллекции", "ars-coll-books-modal");
		const c = this.contentEl;
		let name: HTMLInputElement | null = null;
		if (this.isNew) {
			const field = c.createEl("label", { cls: "ars-coll-field" });
			field.createSpan({ cls: "ars-coll-label", text: "Название" });
			const input = textInput(field, "Например, Алхимия", "Название коллекции");
			input.addEventListener("input", () => this.refresh());
			onEnter(input, () => input.blur());
			name = input;
		} else c.createDiv({ cls: "ars-coll-sub", text: `«${this.opts.name}»` });
		if (this.opts.books.length > 6) {
			const search = c.createEl("input", {
				cls: "ars-coll-search",
				attr: { type: "search", placeholder: "Найти книгу", "aria-label": "Найти книгу", autocomplete: "off", enterkeyhint: "search" },
			});
			search.addEventListener("input", () => {
				this.query = norm(search.value);
				this.renderList();
			});
		}
		const list = c.createDiv({ cls: "ars-coll-list", attr: { role: "group", "aria-label": "Книги" } });
		const hint = c.createDiv({ cls: "ars-coll-hint" });
		const error = c.createDiv({ cls: "ars-dialog-error" });
		error.hide();
		const buttons = c.createDiv({ cls: "ars-dialog-buttons" });
		const cancel = buttons.createEl("button", { text: "Отмена", attr: { type: "button" } });
		cancel.addEventListener("click", () => this.close());
		const save = buttons.createEl("button", { cls: "mod-cta", text: this.isNew ? "Создать" : "Сохранить", attr: { type: "button" } });
		save.addEventListener("click", () => void this.submit());
		this.els = { name, list, hint, save, error };
		this.renderList();
		this.refresh();
		// On a computer the name is typed at once; on iPad and iPhone the keyboard waits for a tap
		if (name && !Platform.isMobile) name.focus();
	}

	private renderList(): void {
		const box = this.els.list;
		box.empty();
		const words = this.query.split(" ").filter(Boolean);
		const shown = this.opts.books.filter((b) => {
			const text = norm(`${b.title} ${b.author}`);
			return words.every((w) => text.includes(w));
		});
		if (!shown.length) {
			box.createDiv({ cls: "ars-reader-muted ars-coll-empty", text: this.opts.books.length ? "Ничего не нашлось." : "В библиотеке пока нет книг." });
			return;
		}
		for (const b of shown) {
			const row = box.createEl("label", { cls: "ars-coll-row ars-coll-book-row" });
			row.dataset.id = b.id;
			const cb = row.createEl("input", { attr: { type: "checkbox" } });
			cb.checked = this.chosen.has(b.id);
			row.append(thumb(b));
			const text = row.createDiv({ cls: "ars-coll-book" });
			text.createDiv({ cls: "ars-coll-book-title", text: b.title });
			if (b.author) text.createDiv({ cls: "ars-coll-book-author", text: b.author });
			cb.addEventListener("change", () => {
				if (cb.checked) this.chosen.add(b.id);
				else this.chosen.delete(b.id);
				this.refresh();
			});
		}
	}

	private typed(): string {
		return this.els.name ? cleanName(this.els.name.value) : this.opts.name;
	}

	private refresh(): void {
		const { hint, save } = this.els;
		const n = this.chosen.size;
		const typed = this.typed();
		const taken = this.isNew && typed ? this.opts.names.find((x) => sameName(x, typed)) : undefined;
		let text: string;
		if (this.isNew && !typed) text = n ? `Отмечено: ${booksText(n)}. Осталось назвать коллекцию.` : "Назови коллекцию и отметь книги.";
		else if (taken) text = `Коллекция «${taken}» уже есть — отмеченные книги добавятся в неё.`;
		else if (!n) text = this.isNew ? "Отметь хотя бы одну книгу: коллекция живёт в карточках книг." : "Без книг коллекции не станет.";
		else text = `Отмечено: ${booksText(n)}.`;
		hint.setText(text);
		save.disabled = this.busy || (this.isNew && (!typed || !n));
	}

	private async submit(): Promise<void> {
		const typed = this.typed();
		if (this.busy || !typed || (this.isNew && !this.chosen.size)) return;
		const name = this.isNew ? canonical(typed, this.opts.names) : this.opts.name;
		const { save, error } = this.els;
		const label = save.getText();
		this.busy = true;
		save.disabled = true;
		save.setText("Сохраняю…");
		error.hide();
		try {
			await this.opts.save(name, new Set(this.chosen));
			this.busy = false;
			this.close();
		} catch (e) {
			console.error("[ars-reader] collection", e);
			this.busy = false;
			error.setText(message(e));
			error.show();
			save.setText(label);
			this.refresh();
		}
	}

	close(): void {
		if (this.busy) return;
		super.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

// ── a new name ──

export interface RenameOptions {
	/** The collection now. */
	from: string;
	names: string[];
	/** Writes the new name, the one already taken when two join. */
	submit(name: string): Promise<void>;
}

/** «Переименовать»: a field with the name. A name that is taken joins the two collections. */
export class RenameCollectionModal extends Modal {
	private busy = false;

	constructor(app: App, private readonly opts: RenameOptions) {
		super(app);
	}

	onOpen(): void {
		setup(this, "Переименовать коллекцию");
		const { from } = this.opts;
		const c = this.contentEl;
		const field = c.createEl("label", { cls: "ars-coll-field" });
		field.createSpan({ cls: "ars-coll-label", text: "Новое название" });
		const input = textInput(field, from, "Новое название коллекции");
		input.value = from;
		const hint = c.createDiv({ cls: "ars-coll-hint" });
		const error = c.createDiv({ cls: "ars-dialog-error" });
		error.hide();
		const buttons = c.createDiv({ cls: "ars-dialog-buttons" });
		const cancel = buttons.createEl("button", { text: "Отмена", attr: { type: "button" } });
		cancel.addEventListener("click", () => this.close());
		const go = buttons.createEl("button", { cls: "mod-cta", text: "Переименовать", attr: { type: "button" } });
		const other = () => {
			const typed = cleanName(input.value);
			return this.opts.names.find((n) => !sameName(n, from) && sameName(n, typed));
		};
		const refresh = () => {
			const typed = cleanName(input.value);
			const taken = other();
			hint.setText(taken ? `Коллекция «${taken}» уже есть — они станут одной.` : "");
			go.disabled = this.busy || !typed || typed === from;
		};
		const submit = async () => {
			const typed = cleanName(input.value);
			if (this.busy || !typed || typed === from) return;
			this.busy = true;
			go.disabled = cancel.disabled = true;
			go.setText("Переименовываю…");
			error.hide();
			try {
				await this.opts.submit(other() ?? typed);
				this.busy = false;
				this.close();
			} catch (e) {
				console.error("[ars-reader] rename collection", e);
				this.busy = false;
				error.setText(message(e));
				error.show();
				go.setText("Переименовать");
				cancel.disabled = false;
				refresh();
			}
		};
		input.addEventListener("input", refresh);
		onEnter(input, () => void submit());
		go.addEventListener("click", () => void submit());
		refresh();
		if (!Platform.isMobile) input.select();
	}

	close(): void {
		if (this.busy) return;
		super.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** «В коллекцию…» for a card: from the library's menu and from the reader's ⋮. */
export function openBookCollections(app: App, cards: Cards, card: TFile, book: string): void {
	new BookCollectionsModal(app, {
		book,
		all: cards.collectionCounts(),
		chosen: cards.collectionsOf(card),
		save: async (next) => {
			if (!app.vault.getFileByPath(card.path)) throw new Error("карточки книги больше нет");
			await cards.setCollections(card, next);
		},
	}).open();
}
