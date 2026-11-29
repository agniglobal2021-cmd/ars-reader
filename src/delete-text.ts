// The words of «Удалить книгу»: sizes and where the files go. No Obsidian here, for the tests.

/** «2,4 МБ», «740 КБ». */
export function sizeText(bytes: number): string {
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
	return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} МБ`;
}

/** Where deleted files go, as Obsidian's setting «Удалённые файлы» says. */
export function trashText(option: string | undefined): string {
	if (option === "local") return "Файлы уйдут в корзину Obsidian на этом устройстве — в папку .trash хранилища.";
	if (option === "none") return "Файлы удалятся насовсем: так выбрано в настройках Obsidian («Файлы и ссылки» → «Удалённые файлы»).";
	return "Файлы уйдут в корзину устройства.";
}
