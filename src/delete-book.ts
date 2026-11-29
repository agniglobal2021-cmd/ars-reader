// «Удалить книгу…»: the dialog says what goes, then the files go to the trash.

import { Notice, type TFile } from "obsidian";
import { sizeText, trashText } from "./delete-text";
import { ConfirmModal } from "./dialogs";
import type ReaderPlugin from "./main";
import { plural } from "./stats";

export function confirmDeleteBook(plugin: ReaderPlugin, card: TFile): void {
	const files = plugin.library.filesOf(card);
	const name = card.basename;
	let outline: HTMLInputElement | null = null;
	new ConfirmModal(plugin.app, {
		title: "Удалить книгу",
		cta: "Удалить",
		working: "Удаляю…",
		warning: true,
		body: (el) => {
			el.createEl("p", { text: `«${name}» уйдёт из библиотеки вместе с файлами:` });
			const list = el.createEl("ul", { cls: "ars-confirm-list" });
			const item = (what: string, text: string) => {
				const li = list.createEl("li");
				li.createSpan({ cls: "ars-confirm-what", text: what });
				li.createSpan({ cls: "ars-confirm-name", text });
			};
			item("Карточка", files.card.basename);
			if (files.book) item("Файл книги", `${files.book.name} · ${sizeText(files.book.stat.size)}`);
			if (files.cover) item("Обложка", files.cover.name);
			if (files.outline) {
				const label = el.createEl("label", { cls: "ars-confirm-option" });
				outline = label.createEl("input", { attr: { type: "checkbox" } });
				const text = label.createDiv();
				text.createDiv({ text: "И конспект" });
				text.createDiv({ cls: "ars-reader-muted", text: `«${files.outline.basename}» — твои записи. Без галочки конспект останется.` });
			}
			const n = files.links;
			if (n) el.createEl("p", { cls: "ars-reader-muted", text: `На карточку ссылаются ещё ${n} ${plural(n, "заметка", "заметки", "заметок")} — в них ссылка станет пустой.` });
			el.createEl("p", { cls: "ars-reader-muted", text: trashText(plugin.library.trashOption()) });
		},
		run: async () => {
			const failed = await plugin.library.deleteBook(files, !!outline?.checked);
			if (failed.length) throw new Error(`не удалились ${failed.join(", ")}`);
			new Notice(`Читальня: книга «${name}» удалена.`, 5000);
		},
	}).open();
}
