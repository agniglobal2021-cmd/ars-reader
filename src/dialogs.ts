import { Modal, Platform, type App } from "obsidian";

export interface ConfirmOptions {
	title: string;
	/** The text of the dialog, drawn into it. */
	body(el: HTMLElement): void;
	/** The button that does it. */
	cta: string;
	/** Its text while it works. */
	working?: string;
	/** Something that cannot be taken back: the button in the warning colour. */
	warning?: boolean;
	/** Does it. Throws when it could not: the dialog stays and says why. */
	run(): Promise<void>;
	/** The dialog is gone, done or not. */
	onClose?(): void;
}

/** «Точно?» for fingers: the text, «Отмена», and the button that does it. */
export class ConfirmModal extends Modal {
	private busy = false;

	constructor(app: App, private readonly opts: ConfirmOptions) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("ars-reader-modal", "ars-confirm-modal");
		if (Platform.isPhone) this.modalEl.addClass("is-phone");
		this.titleEl.setText(this.opts.title);
		this.opts.body(this.contentEl.createDiv({ cls: "ars-confirm-body" }));
		const error = this.contentEl.createDiv({ cls: "ars-dialog-error" });
		error.hide();
		const buttons = this.contentEl.createDiv({ cls: "ars-dialog-buttons" });
		const cancel = buttons.createEl("button", { text: "Отмена", attr: { type: "button" } });
		cancel.addEventListener("click", () => this.close());
		const go = buttons.createEl("button", { cls: this.opts.warning ? "mod-warning" : "mod-cta", text: this.opts.cta, attr: { type: "button" } });
		go.addEventListener("click", () => void this.go(go, cancel, error));
	}

	private async go(go: HTMLButtonElement, cancel: HTMLButtonElement, error: HTMLElement): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		go.disabled = cancel.disabled = true;
		go.setText(this.opts.working ?? this.opts.cta);
		error.hide();
		try {
			await this.opts.run();
			this.busy = false;
			this.close();
		} catch (e) {
			console.error("[ars-reader]", this.opts.title, e);
			this.busy = false;
			error.setText(`Не вышло: ${e instanceof Error ? e.message : String(e)}`);
			error.show();
			go.setText(this.opts.cta);
			go.disabled = cancel.disabled = false;
		}
	}

	/** Not while it works: the dialog would vanish half way. */
	close(): void {
		if (this.busy) return;
		super.close();
	}

	onClose(): void {
		this.contentEl.empty();
		this.opts.onClose?.();
	}
}
