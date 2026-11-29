import { Modal, type App } from "obsidian";
import type { SearchStep } from "../vendor/foliate-js/view.js";

export interface SearchHit {
	cfi: string;
	pre: string;
	match: string;
	post: string;
}

export interface SearchGroup {
	label: string;
	hits: SearchHit[];
}

/** What the search found, kept by the book: opened again, the window shows it as it was. */
export interface SearchState {
	query: string;
	groups: SearchGroup[];
	done: boolean;
}

export interface SearchOptions {
	state: SearchState;
	run(query: string): AsyncGenerator<SearchStep | "done">;
	go(cfi: string): void;
	/** The matches are no longer outlined on the pages. */
	clear(): void;
}

/** Fewer letters find half the book. */
export const SEARCH_MIN = 2;
const WAIT_MS = 350;

const plural = (n: number, one: string, few: string, many: string) => {
	const t = n % 10;
	const h = n % 100;
	return t === 1 && h !== 11 ? one : t >= 2 && t <= 4 && (h < 12 || h > 14) ? few : many;
};

/** «Поиск по книге»: a word or a phrase, the matches chapter by chapter, a tap goes there. */
export class SearchModal extends Modal {
	private input!: HTMLInputElement;
	private statusEl!: HTMLElement;
	private listEl!: HTMLElement;
	private ticket = 0;
	private timer = 0;
	private iter: AsyncGenerator<SearchStep | "done"> | null = null;
	private chosen = false;

	constructor(app: App, private readonly opts: SearchOptions) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("ars-reader-modal", "ars-reader-search-modal");
		this.titleEl.setText("Поиск по книге");
		const row = this.contentEl.createDiv({ cls: "ars-reader-search-row" });
		this.input = row.createEl("input", {
			cls: "ars-reader-search-input",
			attr: { type: "search", placeholder: "Слово или фраза", "aria-label": "Что найти в книге", enterkeyhint: "search", autocapitalize: "off", autocorrect: "off" },
		});
		const reset = row.createEl("button", { cls: "ars-reader-search-reset", text: "Сбросить", attr: { type: "button" } });
		reset.addEventListener("click", () => {
			this.stop();
			this.input.value = "";
			this.opts.state.query = "";
			this.opts.state.groups = [];
			this.opts.state.done = false;
			this.opts.clear();
			this.render();
			this.input.focus();
		});
		this.statusEl = this.contentEl.createDiv({ cls: "ars-reader-muted ars-reader-search-status" });
		this.listEl = this.contentEl.createDiv({ cls: "ars-reader-search-results" });
		this.input.value = this.opts.state.query;
		this.input.addEventListener("input", () => {
			window.clearTimeout(this.timer);
			this.timer = window.setTimeout(() => void this.find(this.input.value), WAIT_MS);
		});
		this.input.addEventListener("keydown", (e) => {
			if (e.key !== "Enter") return;
			e.preventDefault();
			window.clearTimeout(this.timer);
			void this.find(this.input.value, true);
		});
		this.render();
		window.setTimeout(() => this.input.focus(), 0);
	}

	/** Searches anew; the search before stops. */
	private async find(raw: string, force = false): Promise<void> {
		const query = raw.trim();
		const state = this.opts.state;
		if (query === state.query && (state.done || this.iter) && !force) return;
		this.stop();
		const ticket = ++this.ticket;
		state.query = query;
		state.groups = [];
		state.done = false;
		if (query.length < SEARCH_MIN) {
			this.opts.clear();
			this.render();
			return;
		}
		this.render("Ищу…");
		const iter = this.opts.run(query);
		this.iter = iter;
		try {
			for await (const step of iter) {
				if (ticket !== this.ticket) return;
				if (step === "done") break;
				if (step.subitems?.length) {
					state.groups.push({
						label: step.label?.replace(/\s+/g, " ").trim() || "Без главы",
						hits: step.subitems.map((h) => ({ cfi: h.cfi, ...h.excerpt })),
					});
					this.render(this.statusEl.textContent || "Ищу…");
				} else if (typeof step.progress === "number") {
					this.setStatus(`Ищу… ${Math.round(step.progress * 100)}%`);
				}
			}
		} catch (e) {
			console.warn("[ars-reader] search", e);
		} finally {
			if (this.iter === iter) this.iter = null;
		}
		if (ticket !== this.ticket) return;
		state.done = true;
		this.render();
	}

	private stop(): void {
		this.ticket++;
		const iter = this.iter;
		this.iter = null;
		void iter?.return?.(undefined).catch(() => undefined);
	}

	private setStatus(text: string): void {
		this.statusEl.setText(text);
	}

	private render(status?: string): void {
		const { groups, query, done } = this.opts.state;
		const total = groups.reduce((n, g) => n + g.hits.length, 0);
		if (status) this.setStatus(status);
		else if (query.length < SEARCH_MIN) this.setStatus(query ? "Ещё хотя бы одну букву." : "Регистр и «ё» не важны.");
		else if (done) this.setStatus(total ? `Нашлось: ${total} ${plural(total, "место", "места", "мест")}` : "Ничего не нашлось.");
		this.listEl.empty();
		for (const g of groups) {
			const section = this.listEl.createDiv({ cls: "ars-reader-search-group" });
			section.createDiv({ cls: "ars-reader-search-chapter", text: g.label });
			for (const h of g.hits) {
				const b = section.createEl("button", { cls: "ars-reader-search-hit", attr: { type: "button" } });
				b.appendText(h.pre);
				b.createEl("mark", { text: h.match });
				b.appendText(h.post);
				b.addEventListener("click", () => {
					this.chosen = true;
					this.close();
					this.opts.go(h.cfi);
				});
			}
		}
	}

	onClose(): void {
		window.clearTimeout(this.timer);
		this.stop();
		// Closed without going to a match: the outlines go too; after a match they stay to read by
		if (!this.chosen) this.opts.clear();
		this.contentEl.empty();
	}
}
