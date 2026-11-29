import { Modal, Notice, type App } from "obsidian";

export interface NoteOptions {
	/** The highlighted words, shown above the field. */
	quote: string;
	note: string;
	save(note: string): Promise<void>;
}

/** «Заметка»: your words beside a highlight, written into its callout in the card. */
export class HighlightNoteModal extends Modal {
	private busy = false;

	constructor(app: App, private readonly opts: NoteOptions) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("ars-reader-modal", "ars-reader-hl-note-modal");
		this.titleEl.setText("Заметка");
		this.contentEl.createDiv({ cls: "ars-reader-hl-note-quote", text: this.opts.quote });
		const field = this.contentEl.createEl("textarea", {
			cls: "ars-reader-hl-note-field",
			attr: { rows: "5", placeholder: "Что думаешь об этом месте", "aria-label": "Заметка к выделению" },
		});
		field.value = this.opts.note;
		const error = this.contentEl.createDiv({ cls: "ars-dialog-error" });
		const buttons = this.contentEl.createDiv({ cls: "ars-dialog-buttons" });
		const cancel = buttons.createEl("button", { text: "Отмена", attr: { type: "button" } });
		cancel.addEventListener("click", () => this.close());
		const save = buttons.createEl("button", { cls: "mod-cta", text: "Сохранить", attr: { type: "button" } });
		save.addEventListener("click", async () => {
			if (this.busy) return;
			this.busy = true;
			save.disabled = true;
			error.setText("");
			try {
				await this.opts.save(field.value.trim());
				this.busy = false;
				this.close();
			} catch (e) {
				console.error("[ars-reader] note", e);
				this.busy = false;
				save.disabled = false;
				error.setText(`Не вышло: ${e instanceof Error ? e.message : String(e)}`);
				new Notice("Читальня: заметка не записалась.", 6000);
			}
		});
		window.setTimeout(() => {
			field.focus();
			field.setSelectionRange(field.value.length, field.value.length);
		}, 0);
	}

	close(): void {
		if (this.busy) return;
		super.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
