// The plugin's own main.js, run in Chromium against a stand-in Obsidian (test/fake-obsidian.js):
// it loads, the library opens and shows the books, a cover opens the book. Build first.
//   npm run build && npm run test:obsidian
// With Obsidian's stylesheet and the Ars Memoria theme the screenshot looks as on the device:
//   OBSIDIAN_CSS=/path/to/app.css THEME_CSS=/path/to/theme.css npm run test:obsidian
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "test/out");
mkdirSync(out, { recursive: true });
let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => {
	if (ok) passed++;
	else failed++;
	console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok && detail ? `\n      ${detail}` : ""}`);
};

// ── A class of the plugin that reuses a name Obsidian's own class gives a meaning ──
// Obsidian calls these on its views, modals and plugins. A method of the same name in a subclass
// takes their place without a word from TypeScript, since most of them are not in obsidian.d.ts:
// LibraryView.open(book) once stood in for View.open(container), and the library stayed blank.
// The names come from Obsidian 1.15's classes; the hooks a plugin is meant to override are allowed.
const INTERNAL = {
	Component: "load unload addChild removeChild register registerEvent registerDomEvent registerScopeEvent registerInterval _loaded _events _children",
	View: "app close containerEl getSideTooltipPlacement handleCopy handleCut handlePaste icon leaf open scope",
	ItemView: "actionsEl addAction backButtonEl canDropAnywhere contentEl forwardButtonEl handleDrop headerEl leftSidebarToggleEl moreOptionsButtonEl onGroupChange onMoreOptions onMoreOptionsMenu titleContainerEl titleEl titleParentEl updateNavButtons",
	FileView: "allowNoFile createBreadcrumb file loadFile receiveSyncState renderBreadcrumbs syncState",
	Modal: "animateClose animateOpen app bgEl bgOpacity canAnimate canDismiss containerEl contentEl dimBackground doc getRootEl hasInitialInputFocus headerEl isAnimated isOpen modalEl onClickOutside onCloseCallback onEscapeKey onHistoryBack onWindowClose open scope selection setBackgroundOpacity setCloseCallback setContent setDimBackground setTitle shouldAnimateOpen shouldRestoreSelection titleEl win",
	Plugin: "_lastDataModifiedTime _onConfigFileChange _userDisabled addCommand addRibbonIcon addSettingTab addStatusBarItem app getModifiedTime loadCSS loadData manifest onConfigFileChange onUserEnable registerBasesView registerCliHandler registerCodeMirror registerEditorExtension registerEditorSuggest registerExtensions registerGlobalFunc registerHoverLinkSource registerInstanceFunc registerMarkdownCodeBlockProcessor registerMarkdownPostProcessor registerObsidianProtocolHandler registerView removeCommand saveData settingTab",
};
const LINEAGE = {
	FileView: ["FileView", "ItemView", "View", "Component"],
	ItemView: ["ItemView", "View", "Component"],
	Modal: ["Modal"],
	SuggestModal: ["Modal"],
	FuzzySuggestModal: ["Modal"],
	Plugin: ["Plugin", "Component"],
	Component: ["Component"],
	MarkdownRenderChild: ["Component"],
	PluginSettingTab: [],
};
/** Overridden on purpose, calling super: a form that must not close while it writes the book. */
const MEANT = new Set(["BookForm.close"]);
const bundle = readFileSync(process.env.MAIN || join(root, "main.js"), "utf8");
const classes = [...bundle.matchAll(/var (\w+) = class(?: \w+)? extends import_obsidian\d*\.(\w+) \{/g)];
check("the bundle has the plugin's classes", classes.length >= 8, `${classes.length}`);
for (const m of classes) {
	const [, name, parent] = m;
	let depth = 0;
	let i = m.index + m[0].length - 1;
	const start = i;
	for (; i < bundle.length; i++) {
		if (bundle[i] === "{") depth++;
		else if (bundle[i] === "}" && --depth === 0) break;
	}
	const body = bundle.slice(start, i + 1);
	const members = new Set([...body.matchAll(/^ {2}(?:async |get |set |static )?([A-Za-z_$][\w$]*)\s*[(=;]/gm)].map((x) => x[1]));
	const taken = new Set((LINEAGE[parent] ?? []).flatMap((c) => INTERNAL[c].split(" ")));
	const clash = [...members].filter((n) => taken.has(n) && !MEANT.has(`${name}.${n}`));
	check(`${name} keeps Obsidian's own ${parent} methods`, clash.length === 0, clash.join(", "));
}

// ── The plugin in the stand-in Obsidian ──
const extra = [];
for (const [env, name] of [["OBSIDIAN_CSS", "app.css"], ["THEME_CSS", "theme.css"]]) {
	const path = process.env[env];
	if (path && existsSync(path)) extra.push([name, path]);
}
const BOOK = "06 Other/Books/Тест Тестов — Светлый град.epub";
// Without Obsidian's stylesheet its panes still fill the screen, as they do in the app
const LAYOUT = ".app-container,.horizontal-main-container,.workspace,.workspace-split,.workspace-tabs,.workspace-tab-container,.workspace-leaf{height:100%}.workspace,.workspace-tabs{display:flex}.workspace-tabs{flex-direction:column;flex:1}.workspace-split{flex:1}.workspace-tab-container{flex:1;display:flex}.workspace-leaf{flex:1;display:flex;flex-direction:column}.workspace-leaf-content{height:100%;display:flex;flex-direction:column}.view-content{flex:1 1 auto;min-height:0}";
const CARD = "03 Resources/Литература/Книги/Тест Тестов — Светлый град.md";
const routes = {
	"/": () => `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${extra.map(([name]) => `<link rel="stylesheet" href="/${name}">`).join("\n")}
<link rel="stylesheet" href="/styles.css"><style>html,body{height:100%;margin:0}${extra.some(([n]) => n === "app.css") ? "" : LAYOUT}</style></head>
<body class="theme-light is-mobile is-tablet"><div class="app-container"><div class="horizontal-main-container"><div class="workspace">
<div class="workspace-ribbon side-dock-ribbon mod-left ribbon"></div>
<div class="workspace-split mod-vertical mod-root"><div class="workspace-tabs mod-top"><div class="workspace-tab-header-container"></div><div class="workspace-tab-container"></div></div></div>
</div></div></div><script src="/fake-obsidian.js"></script></body></html>`,
	"/styles.css": () => readFileSync(join(root, "styles.css")),
	"/fake-obsidian.js": () => readFileSync(join(root, "test/fake-obsidian.js")),
	"/main.js": () => bundle,
	"/book.epub": () => readFileSync(join(root, "test/books/Светлый град.epub")),
	...Object.fromEntries(extra.map(([name, path]) => [`/${name}`, () => readFileSync(path)])),
};
const TYPES = { ".css": "text/css", ".js": "text/javascript", ".epub": "application/epub+zip" };
const server = createServer((req, res) => {
	const route = routes[new URL(req.url, "http://x").pathname];
	if (!route) return res.writeHead(404).end();
	res.writeHead(200, { "Content-Type": TYPES[extname(req.url)] ?? "text/html; charset=utf-8" });
	res.end(route());
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true });
const p = await ctx.newPage();
const consoleErrors = [];
p.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
p.on("pageerror", (e) => consoleErrors.push(e.message));
await p.goto(`http://127.0.0.1:${server.address().port}/`);

const loaded = await p.evaluate(async ({ BOOK, CARD }) => {
	// The iPhone app's StatusBar plugin, as Obsidian's Capacitor carries it
	window.__statusBar = [];
	window.Capacitor = {
		isNativePlatform: () => true,
		Plugins: { StatusBar: { hide: async () => window.__statusBar.push("hide"), show: async () => window.__statusBar.push("show") } },
	};
	const book = await (await fetch("/book.epub")).arrayBuffer();
	window.app = window.__makeApp([
		{ path: "01 Permanent Notes/009 Библиотека.md", data: "", fm: {} },
		{ path: BOOK, data: book },
		{ path: CARD, data: "---\n---\n", fm: { "Название": "Светлый град", "Автор": ["Тест Тестов"], "Статус": "читаю", "Прогресс": 30, "Файл": `[[${BOOK}]]`, "Формат": "epub", "Коллекции": ["Проверка"], "Обложка": "[[Тест Тестов — Светлый град (обложка).jpg]]", "Конспект": "[[Тест Тестов — Светлый град (конспект)]]" } },
		{ path: "06 Other/Archive/Files/Тест Тестов — Светлый град (обложка).jpg", data: new ArrayBuffer(8) },
		{ path: "03 Resources/Литература/Конспекты/Тест Тестов — Светлый град (конспект).md", data: "## Глава 1\n- **мысль**\n", fm: { "Книга": "[[Тест Тестов — Светлый град]]" } },
		{ path: "03 Resources/Литература/Книги/Иван Иванов — Не открытая.md", data: "", fm: { "Название": "Не открытая", "Автор": "Иван Иванов", "Статус": "не начал", "Отпечаток": "0123" } },
		{ path: "03 Resources/Литература/Книги/Иван Иванов — Вторая.md", data: "", fm: { "Название": "Вторая", "Автор": ["Иван Иванов"], "Статус": "не начал", "Отпечаток": "0789" } },
		{ path: "03 Resources/Литература/Книги/Пётр Петров — Третья.md", data: "", fm: { "Название": "Третья", "Автор": "Пётр Петров", "Статус": "дочитал", "Отпечаток": "0456", "Конспект": "[[Пётр Петров — Третья (конспект)]]" } },
		{ path: "03 Resources/Литература/Конспекты/Пётр Петров — Третья (конспект).md", data: "", fm: { "Книга": "[[Пётр Петров — Третья]]" } },
		{ path: "06 Other/Books/Пробный.pdf", data: new ArrayBuffer(8) },
		{ path: "Разное/Чужой.pdf", data: new ArrayBuffer(8) },
	]);
	window.__book = BOOK;
	window.__card = CARD;
	const code = await (await fetch("/main.js")).text();
	const module = { exports: {} };
	const modules = { obsidian: window.__obsidian, "@codemirror/view": window.__codemirrorView };
	const req = (n) => {
		if (!(n in modules)) throw new Error(`no module ${n}`);
		return modules[n];
	};
	new Function("module", "exports", "require", code)(module, module.exports, req);
	const Plugin = module.exports.default ?? module.exports;
	const plugin = window.plugin = new Plugin(window.app, { id: "ars-reader", name: "Читальня", version: "test", dir: ".obsidian/plugins/ars-reader" });
	try {
		await plugin.load();
		await new Promise((r) => setTimeout(r, 50));
		return "ok";
	} catch (e) {
		return String(e?.stack ?? e);
	}
}, { BOOK, CARD });
check("the plugin loads", loaded === "ok", loaded);

const leafState = () => p.evaluate(() => {
	const v = app.workspace.activeLeaf?.view;
	return { type: v?.getViewType(), title: v?.getDisplayText(), children: v?.contentEl?.childElementCount ?? 0 };
});

// The «Библиотека» button
await p.evaluate(() => plugin.openLibrary());
await p.waitForTimeout(600);
let state = await leafState();
check("«Библиотека» opens the dashboard", state.type === "ars-library" && state.title === "009 Библиотека", JSON.stringify(state));
const shown = await p.evaluate(() => {
	const r = document.querySelector(".ars-lib-title")?.getBoundingClientRect();
	return {
		title: r ? r.width > 0 && r.height > 0 : false,
		hero: document.querySelector(".ars-lib-hero .ars-lib-hero-title")?.textContent ?? null,
		books: document.querySelectorAll(".ars-lib-book").length,
		chips: [...document.querySelectorAll(".ars-lib-chip")].map((c) => c.textContent),
	};
});
check("the dashboard is on screen, not a blank pane", shown.title, JSON.stringify(shown));
check("«Читаю сейчас» is the book being read", shown.hero === "Светлый град", JSON.stringify(shown));
check("the shelves and the collection are there", shown.books >= 2 && shown.chips.some((c) => c.startsWith("Проверка")), JSON.stringify(shown));
const note = await p.evaluate(() => app.vault.getFileByPath("01 Permanent Notes/009 Библиотека.md").data);
check("the empty note got its base", note.startsWith("```base") && note.includes("03 Resources/Литература/Книги"), note.slice(0, 80));
await p.screenshot({ path: join(out, "obsidian-library.png") });

// The note itself, tapped in the file list (and by Homepage)
await p.evaluate(async () => {
	const leaf = app.workspace.newLeaf();
	await leaf.openFile(app.vault.getFileByPath("01 Permanent Notes/009 Библиотека.md"));
});
await p.waitForTimeout(400);
state = await leafState();
check("the note opens as the dashboard too", state.type === "ars-library" && state.children > 0, JSON.stringify(state));

// PDFs: of the library in Читальня, others in Obsidian's viewer. The files are not real PDFs:
// the reader says so, and that message is no failure here.
const before = consoleErrors.length;
const pdfs = await p.evaluate(async () => {
	const types = [];
	for (const path of ["06 Other/Books/Пробный.pdf", "Разное/Чужой.pdf"]) {
		const leaf = app.workspace.newLeaf();
		await leaf.setViewState({ type: "pdf", state: { file: path } });
		types.push(leaf.view.getViewType());
	}
	return types;
});
check("a PDF of the library opens in Читальня, another in Obsidian's viewer", pdfs[0] === "ars-reader" && pdfs[1] === "pdf", JSON.stringify(pdfs));
consoleErrors.splice(before, consoleErrors.length - before, ...consoleErrors.slice(before).filter((e) => !/File type not supported/.test(e)));

// «Продолжить» opens the book in the same pane
await p.evaluate(async () => {
	const leaf = app.workspace.getLeavesOfType("ars-library")[0];
	app.workspace.setActiveLeaf(leaf);
	await app.workspace.revealLeaf(leaf);
	leaf.view.contentEl.querySelector(".ars-lib-continue")?.click();
});
await p.waitForTimeout(3000);
const reading = await p.evaluate(() => {
	const v = app.workspace.activeLeaf?.view;
	return { type: v?.getViewType(), file: v?.file?.path ?? null, book: !!v?.contentEl?.querySelector(".ars-reader-book") };
});
check("«Продолжить» opens the book", reading.type === "ars-reader" && reading.file === BOOK && reading.book, JSON.stringify(reading));
await p.screenshot({ path: join(out, "obsidian-book.png") });

// Full screen: a tap in the middle of the page hides every bar and the clock line, another brings them back
const screen = () => p.evaluate(() => ({
	on: document.body.classList.contains("ars-reader-immersive"),
	tabs: getComputedStyle(document.querySelector(".workspace-tab-header-container")).display,
	bg: document.body.style.getPropertyValue("--ars-reader-fullscreen-bg"),
	clock: window.__statusBar.slice(),
}));
/** A tap in the middle of the page, wherever the book is on screen */
const middle = async () => {
	const info = await p.evaluate(() => {
		const v = app.workspace.activeLeaf?.view;
		const r = v?.contentEl?.querySelector(".ars-reader-book")?.getBoundingClientRect();
		return { type: v?.getViewType(), rect: r && [r.x, r.y, r.width, r.height].map(Math.round) };
	});
	if (!info.rect?.[3]) console.log("the book has no height:", JSON.stringify(info));
	const [x, y, w, h] = info.rect ?? [0, 0, 1180, 820];
	await p.mouse.click(x + w / 2, y + h / 2);
	await p.waitForTimeout(500);
};
// The iPad screen split in two — a note beside the book — and an outline pinned at the side
await p.evaluate(() => {
	const other = document.createElement("div");
	other.className = "workspace-tabs mod-top";
	other.id = "other-pane";
	other.innerHTML = '<div class="workspace-tab-header-container"></div><div class="workspace-tab-container"><div class="workspace-leaf"><div class="workspace-leaf-content" data-type="markdown"><div class="view-content">Заметка рядом</div></div></div></div><hr class="workspace-leaf-resize-handle">';
	document.querySelector(".mod-root").append(other);
	const drawer = document.createElement("div");
	drawer.className = "workspace-drawer mod-right is-pinned";
	drawer.id = "pinned-drawer";
	drawer.textContent = "Скелет главы";
	document.querySelector(".workspace").append(drawer);
});
await p.waitForTimeout(400);
const sides = () => p.evaluate(() => ({
	note: getComputedStyle(document.getElementById("other-pane")).display,
	handle: getComputedStyle(document.querySelector("#other-pane .workspace-leaf-resize-handle")).display,
	drawer: getComputedStyle(document.getElementById("pinned-drawer")).display,
	width: Math.round(app.workspace.activeLeaf.view.contentEl.getBoundingClientRect().width),
}));
const split = await sides();
await middle();
let fs = await screen();
check("a tap in the middle: full screen, no tabs, the clock line hidden", fs.on && fs.tabs === "none" && fs.clock.at(-1) === "hide" && fs.bg !== "", JSON.stringify(fs));
let side = await sides();
check("full screen: the note beside the book and the pinned panel step aside, the book takes the screen", side.note === "none" && side.handle === "none" && side.drawer === "none" && side.width > split.width, JSON.stringify({ split, side }));
await middle();
fs = await screen();
check("another tap: the bars and the clock are back", !fs.on && fs.tabs !== "none" && fs.clock.at(-1) === "show", JSON.stringify(fs));
side = await sides();
check("…and the note and the panel too", side.note !== "none" && side.drawer !== "none" && side.width === split.width, JSON.stringify(side));
await p.evaluate(() => {
	document.getElementById("other-pane").remove();
	document.getElementById("pinned-drawer").remove();
});

// iPhone: no Obsidian header above the page — the text starts right below the camera cut-out
await p.setViewportSize({ width: 390, height: 844 });
await p.evaluate(() => {
	document.body.classList.remove("is-tablet");
	document.body.classList.add("is-phone", "is-floating-nav");
	document.body.style.setProperty("--safe-area-inset-top", "47px");
	// a phone shows one group of tabs, the one Obsidian marks visible
	app.workspace.activeLeaf.view.containerEl.closest(".workspace-tabs").classList.add("mod-visible");
	window.dispatchEvent(new Event("resize"));
});
await p.waitForTimeout(1200);
await p.screenshot({ path: join(out, "obsidian-phone-bars.png") });
await middle();
await p.waitForTimeout(700);
await p.screenshot({ path: join(out, "obsidian-phone-fullscreen.png") });
const phone = await p.evaluate(() => {
	const v = app.workspace.activeLeaf.view;
	const book = v.contentEl.querySelector(".ars-reader-book").getBoundingClientRect();
	const root = getComputedStyle(document.querySelector(".workspace > .mod-root"));
	return {
		on: document.body.classList.contains("ars-reader-immersive"),
		top: Math.round(book.top),
		bottom: Math.round(innerHeight - book.bottom),
		fade: root.maskImage ?? root.webkitMaskImage,
		strip: getComputedStyle(document.elementFromPoint(innerWidth / 2, 20)).backgroundColor,
		pageColor: (() => {
			const probe = document.createElement("div");
			probe.style.color = getComputedStyle(v.contentEl).getPropertyValue("--ars-reader-page-bg");
			document.body.append(probe);
			const c = getComputedStyle(probe).color;
			probe.remove();
			return c;
		})(),
	};
});
check("iPhone full screen: the page starts below the cut-out, nothing fades at the bottom", phone.on && phone.top === 47 && phone.bottom === 0 && (phone.fade ?? "none") === "none", JSON.stringify(phone));
check("…and the strip by the cut-out is the colour of the page", phone.strip === phone.pageColor, JSON.stringify(phone));
await middle();
await p.evaluate(() => {
	document.body.classList.remove("is-phone", "is-floating-nav");
	document.body.classList.add("is-tablet");
	document.querySelector(".mod-visible")?.classList.remove("mod-visible");
	document.body.style.removeProperty("--safe-area-inset-top");
	window.dispatchEvent(new Event("resize"));
});
await p.setViewportSize({ width: 1180, height: 820 });
await p.waitForTimeout(600);
// «Открывать книгу во весь экран»
await p.evaluate(() => plugin.updateSettings({ fullscreen: true }));
await p.evaluate(async () => {
	const leaf = app.workspace.activeLeaf;
	await leaf.setViewState({ type: "empty", state: {} });
	await plugin.openBook(app.vault.getFileByPath(window.__book), leaf);
});
await p.waitForTimeout(2500);
fs = await screen();
check("«Открывать книгу во весь экран»: the book opens full screen", fs.on && fs.clock.at(-1) === "hide", JSON.stringify(fs));
// another pane in front: everything back
await p.evaluate(() => {
	const leaf = app.workspace.getLeavesOfType("ars-library")[0] ?? app.workspace.newLeaf();
	app.workspace.setActiveLeaf(leaf);
});
await p.waitForTimeout(200);
fs = await screen();
check("leaving the book brings the bars and the clock back", !fs.on && fs.clock.at(-1) === "show", JSON.stringify(fs));
await p.evaluate(() => plugin.updateSettings({ fullscreen: false }));

// ── Bookmarks: the button, the ribbon, «## Закладки» in the card, the list, a link to the place ──
const reader = () => p.evaluate(() => {
	const leaf = app.workspace.getLeavesOfType("ars-reader").find((l) => l.view.file?.path === window.__book);
	const v = leaf?.view;
	const b = v?.containerEl.querySelector(".ars-reader-bookmark");
	return {
		active: !!leaf && app.workspace.activeLeaf === leaf,
		button: !!b,
		rightmost: !!b && b === v.actionsEl.lastElementChild,
		marked: !!b?.classList.contains("is-marked"),
		label: b?.getAttribute("aria-label") ?? null,
		ribbon: !!v?.contentEl.querySelector(".ars-reader-ribbon.is-shown"),
		card: app.vault.getFileByPath(window.__card)?.data ?? "",
	};
});
const lastModal = (fn) => p.evaluate((fn) => new Function("m", `return (${fn})(m)`)([...document.querySelectorAll(".modal-container .modal")].at(-1)), fn.toString());
await p.evaluate(async () => {
	const leaf = app.workspace.getLeavesOfType("ars-reader").find((l) => l.view.file?.path === window.__book);
	app.workspace.setActiveLeaf(leaf);
	await app.workspace.revealLeaf(leaf);
});
await p.waitForTimeout(400);
// Past the cover, to a page of text
await p.evaluate(() => app.workspace.activeLeaf.view.next());
await p.waitForTimeout(700);
await p.evaluate(() => app.workspace.activeLeaf.view.next());
await p.waitForTimeout(700);
let rd = await reader();
check("the book has a «Закладка» button, rightmost, by ⋮", rd.button && rd.rightmost && !rd.marked && rd.label === "Закладка", JSON.stringify(rd));
await p.evaluate(() => app.workspace.activeLeaf.view.containerEl.querySelector(".ars-reader-bookmark").click());
await p.waitForTimeout(500);
rd = await reader();
check("a tap: the page has a bookmark — the button is pressed, a ribbon over the page", rd.marked && rd.ribbon && rd.label === "Убрать закладку", JSON.stringify(rd));
const line = /^- \[(.+?)\]\((obsidian:\/\/ars-reader\?book=([0-9a-f]+)&at=([^)\s]+))\)(?: «(.+)»)?$/m.exec(rd.card);
check("…and a line in the card under «## Закладки»: chapter and percent, a link to the place, the first words",
	/^## Закладки$/m.test(rd.card) && !!line && /\d+%$/.test(line[1]) && !!line[5], rd.card);
await p.screenshot({ path: join(out, "obsidian-bookmark.png") });
await p.evaluate(() => app.workspace.activeLeaf.view.next());
await p.waitForTimeout(900);
rd = await reader();
check("the next page has no bookmark", !rd.marked && !rd.ribbon, JSON.stringify(rd));
await p.evaluate(() => app.workspace.activeLeaf.view.openToc("bookmarks"));
await p.waitForTimeout(300);
const list = await lastModal((m) => ({
	tabs: [...m.querySelectorAll(".ars-reader-tab")].map((t) => t.textContent),
	active: m.querySelector(".ars-reader-tab.is-active")?.dataset.tab,
	rows: [...m.querySelectorAll(".ars-reader-bm-label")].map((r) => r.textContent),
}));
check("«Закладки» beside «Оглавление», with the bookmark", list.tabs.join("|") === "Оглавление|Закладки1" && list.active === "bookmarks" && list.rows.length === 1 && list.rows[0] === line?.[1], JSON.stringify(list));
await p.screenshot({ path: join(out, "obsidian-bookmarks-list.png") });
await lastModal((m) => m.querySelector(".ars-reader-bm-go").click());
await p.waitForTimeout(900);
rd = await reader();
check("a tap on it goes back to its page", rd.marked && rd.ribbon, JSON.stringify(rd));
// The link in the card, tapped in another pane: the open book comes forward at the place
await p.evaluate(() => app.workspace.activeLeaf.view.next());
await p.waitForTimeout(900);
await p.evaluate(() => app.workspace.setActiveLeaf(app.workspace.getLeavesOfType("ars-library")[0]));
const place = { action: "ars-reader", book: line?.[3] ?? "", at: decodeURIComponent(line?.[4] ?? "") };
await p.evaluate((place) => window.__protocol["ars-reader"](place), place);
await p.waitForTimeout(900);
rd = await reader();
check("the card's link: the open book comes forward, on the bookmark's page", rd.active && rd.marked, JSON.stringify(rd));
// …and a book that is not open opens there
await p.evaluate(async () => {
	const leaf = app.workspace.getLeavesOfType("ars-reader").find((l) => l.view.file?.path === window.__book);
	await leaf.setViewState({ type: "empty", state: {} });
	app.workspace.setActiveLeaf(app.workspace.newLeaf());
});
await p.evaluate((place) => window.__protocol["ars-reader"](place), place);
await p.waitForTimeout(2500);
rd = await reader();
check("…a book that is not open opens on the bookmark's page", rd.active && rd.marked, JSON.stringify(rd));
// ✕ in the list: out of the card; with the last one the section goes
await p.evaluate(() => app.workspace.activeLeaf.view.openToc("bookmarks"));
await p.waitForTimeout(300);
await lastModal((m) => m.querySelector(".ars-reader-bm-remove").click());
await p.waitForTimeout(500);
const emptied = await lastModal((m) => m.querySelector(".modal-content").textContent);
await p.evaluate(() => document.querySelectorAll(".modal-container").forEach((m) => m.remove()));
rd = await reader();
check("✕ takes the bookmark out of the card, and «## Закладки» with it", !/Закладки/.test(rd.card) && !rd.marked && /Закладок пока нет/.test(emptied), JSON.stringify({ card: rd.card, emptied }));
await p.evaluate(() => app.workspace.activeLeaf.view.containerEl.querySelector(".ars-reader-bookmark").click());
await p.waitForTimeout(400);
await p.evaluate(() => app.workspace.activeLeaf.view.containerEl.querySelector(".ars-reader-bookmark").click());
await p.waitForTimeout(400);
rd = await reader();
check("the button on a page with a bookmark takes it off", !rd.marked && !rd.ribbon && !/Закладки/.test(rd.card), JSON.stringify(rd));

// ── Collections and deleting, through the dashboard's own buttons and menus ──
const NOT_OPENED = "03 Resources/Литература/Книги/Иван Иванов — Не открытая.md";
const THIRD = "03 Resources/Литература/Книги/Пётр Петров — Третья.md";
const fmOf = (path) => p.evaluate((path) => app.vault.getFileByPath(path)?.fm ?? null, path);
await p.evaluate(async () => {
	const leaf = app.workspace.getLeavesOfType("ars-library")[0];
	app.workspace.setActiveLeaf(leaf);
	await app.workspace.revealLeaf(leaf);
});
await p.waitForTimeout(500);
/** The long press on a book of the dashboard: the menu's items, «!» before a warning one. */
const bookMenu = (title) => p.evaluate((title) => {
	const v = app.workspace.getLeavesOfType("ars-library")[0].view;
	const el = [...v.contentEl.querySelectorAll(".ars-lib-book, .ars-lib-hero-cover")]
		.find((b) => (b.getAttribute("aria-label") ?? "").replace(/^Продолжить: /, "").startsWith(title));
	if (!el) return null;
	el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
	return window.__menus.at(-1).items.map((i) => (i.warning ? "!" : "") + i.title);
}, title);
const tapItem = (title) => p.evaluate((title) => window.__menus.at(-1).items.find((i) => i.title === title)?.click?.(), title);
const modal = () => p.evaluate(() => {
	const m = [...document.querySelectorAll(".modal-container .modal")].at(-1);
	return m ? { title: m.querySelector(".modal-title")?.textContent, cls: m.className, text: m.querySelector(".modal-content")?.textContent } : null;
});
const inModal = (fn, ...args) => p.evaluate(([fn, args]) => {
	const m = [...document.querySelectorAll(".modal-container .modal")].at(-1);
	const type = (input, text) => { input.value = text; input.dispatchEvent(new Event("input")); };
	const tick = (row) => { const cb = row.querySelector("input[type=checkbox]"); cb.checked = !cb.checked; cb.dispatchEvent(new Event("change")); };
	const button = (text) => [...m.querySelectorAll("button")].find((b) => b.textContent === text);
	const rows = () => [...m.querySelectorAll(".ars-coll-row")];
	const row = (text) => rows().find((r) => r.textContent.includes(text));
	return new Function("m", "type", "tick", "button", "rows", "row", "args", `return (${fn})(m, type, tick, button, rows, row, ...args)`)(m, type, tick, button, rows, row, args);
}, [fn.toString(), args]);

let items = await bookMenu("Не открытая");
check("a book's menu: «В коллекцию…» and «Удалить книгу…»", items?.includes("В коллекцию…") && items?.at(-1) === "!Удалить книгу…", JSON.stringify(items));
await tapItem("В коллекцию…");
await p.waitForTimeout(100);
let dlg = await modal();
check("«В коллекцию…» opens the book's collections", dlg?.title === "Коллекции" && /Проверка/.test(dlg.text ?? ""), JSON.stringify(dlg));
await inModal((m, type, tick, button) => {
	type(m.querySelector(".ars-coll-new input"), "  Алхимия ");
	button("Создать").click();
});
await p.waitForTimeout(150);
let fm = await fmOf(NOT_OPENED);
check("a new collection by its name: the book is in it at once", JSON.stringify(fm?.["Коллекции"]) === JSON.stringify(["Алхимия"]), JSON.stringify(fm));
await inModal((m, type, tick, button, rows, row) => tick(row("Проверка")));
await p.waitForTimeout(150);
await inModal((m, type, tick, button, rows, row) => tick(row("Алхимия")));
await p.waitForTimeout(150);
fm = await fmOf(NOT_OPENED);
check("a tap puts the book in, another takes it out", JSON.stringify(fm?.["Коллекции"]) === JSON.stringify(["Проверка"]), JSON.stringify(fm));
await p.screenshot({ path: join(out, "obsidian-book-collections.png") });
await inModal((m, type, tick, button) => button("Готово").click());

// «＋ Коллекция»: a name and the books
await p.evaluate(() => app.workspace.getLeavesOfType("ars-library")[0].view.contentEl.querySelector(".ars-lib-chip.is-add").click());
await p.waitForTimeout(100);
dlg = await modal();
check("«＋ Коллекция» opens a checklist of the books", dlg?.title === "Новая коллекция" && /Светлый град/.test(dlg.text ?? "") && /Не открытая/.test(dlg.text ?? ""), JSON.stringify(dlg));
const createOff = await inModal((m, type, tick, button) => {
	type(m.querySelector(".ars-coll-field input"), "Герметизм");
	return button("Создать").disabled;
});
check("…«Создать» waits for a book", createOff === true);
await p.screenshot({ path: join(out, "obsidian-new-collection.png") });
await inModal((m, type, tick, button, rows, row) => {
	tick(row("Светлый град"));
	tick(row("Не открытая"));
	button("Создать").click();
});
await p.waitForTimeout(900);
const lib = () => p.evaluate(() => {
	const v = app.workspace.getLeavesOfType("ars-library")[0].view;
	return {
		filter: JSON.stringify(v.ui.filter),
		title: v.contentEl.querySelector(".ars-lib-results .ars-lib-section-title")?.textContent ?? null,
		books: [...v.contentEl.querySelectorAll(".ars-lib-results .ars-lib-book-title")].map((b) => b.textContent),
		tools: [...v.contentEl.querySelectorAll(".ars-lib-collection-tools button")].map((b) => b.textContent),
		all: [...v.contentEl.querySelectorAll(".ars-lib-book-title, .ars-lib-hero-title")].map((b) => b.textContent),
	};
});
let page = await lib();
fm = await fmOf(CARD);
check("the new collection is in both cards, its page is open", page.title === "Герметизм" && page.books.length === 2
	&& fm?.["Коллекции"]?.includes("Герметизм") && (await fmOf(NOT_OPENED))?.["Коллекции"]?.includes("Герметизм"), JSON.stringify(page));
check("…with its buttons", page.tools.join("|") === "Добавить книги|Переименовать|Удалить коллекцию", page.tools.join("|"));
await p.screenshot({ path: join(out, "obsidian-collection-page.png") });
items = await bookMenu("Не открытая");
check("on a collection's page a book can be taken out of it", items?.includes("Убрать из «Герметизм»"), JSON.stringify(items));

// Rename, then delete the collection
await p.evaluate(() => app.workspace.getLeavesOfType("ars-library")[0].view.contentEl.querySelector('[data-action="rename"]').click());
await p.waitForTimeout(100);
await inModal((m, type, tick, button) => {
	type(m.querySelector(".ars-coll-field input"), "Герметика");
	button("Переименовать").click();
});
await p.waitForTimeout(900);
page = await lib();
check("renamed in every card, the page follows", page.title === "Герметика" && (await fmOf(CARD))?.["Коллекции"]?.includes("Герметика")
	&& !(await fmOf(NOT_OPENED))?.["Коллекции"]?.includes("Герметизм"), JSON.stringify({ page, fm: await fmOf(NOT_OPENED) }));
await p.evaluate(() => app.workspace.getLeavesOfType("ars-library")[0].view.contentEl.querySelector('[data-action="delete"]').click());
await p.waitForTimeout(100);
dlg = await modal();
check("deleting a collection says the books stay", dlg?.title === "Удалить коллекцию" && /Книги останутся/.test(dlg.text ?? ""), JSON.stringify(dlg));
await inModal((m) => m.querySelector(".ars-dialog-buttons .mod-warning").click());
await p.waitForTimeout(900);
page = await lib();
check("the collection is gone from the cards, the books are not", JSON.stringify((await fmOf(CARD))?.["Коллекции"]) === JSON.stringify(["Проверка"])
	&& JSON.stringify((await fmOf(NOT_OPENED))?.["Коллекции"]) === JSON.stringify(["Проверка"]) && page.filter === JSON.stringify({ kind: "all" }), JSON.stringify(page));

// ── Authors: a folder for an author with several books, «Все книги автора» from a book ──
const chipTap = (label) => p.evaluate((label) => {
	const v = app.workspace.getLeavesOfType("ars-library")[0].view;
	[...v.contentEl.querySelectorAll(".ars-lib-chip")].find((c) => c.firstElementChild?.textContent === label)?.click();
}, label);
await chipTap("Авторы");
await p.waitForTimeout(150);
const authorTiles = await p.evaluate(() => [...app.workspace.getLeavesOfType("ars-library")[0].view.contentEl.querySelectorAll(".ars-lib-authors .ars-lib-book")]
	.map((t) => `${t.classList.contains("ars-lib-folder") ? "папка " : ""}${t.querySelector(".ars-lib-book-title")?.textContent}`));
check("«Авторы»: by surname, an author with two books is a folder", authorTiles.join("|") === "папка Иван Иванов|Пётр Петров|Тест Тестов", authorTiles.join("|"));
await p.screenshot({ path: join(out, "obsidian-authors.png") });
await p.evaluate(() => app.workspace.getLeavesOfType("ars-library")[0].view.contentEl.querySelector('.ars-lib-folder[data-author="Иван Иванов"]').click());
await p.waitForTimeout(150);
page = await lib();
check("the folder opens the author's books", page.title === "Иван Иванов" && page.books.join("|") === "Вторая|Не открытая", JSON.stringify(page));
items = await bookMenu("Вторая");
check("on the author's page a book's menu does not offer the same author again", !!items && !items.includes("Все книги автора"), JSON.stringify(items));
await chipTap("Все");
await p.waitForTimeout(150);
items = await bookMenu("Третья");
check("a book's menu: «Все книги автора»", items?.includes("Все книги автора"), JSON.stringify(items));
await tapItem("Все книги автора");
await p.waitForTimeout(150);
page = await lib();
check("…opens the author's page", page.title === "Пётр Петров" && page.books.join("|") === "Третья", JSON.stringify(page));
await chipTap("Все");
await p.waitForTimeout(150);

// Deleting a book: the outline only when asked
items = await bookMenu("Третья");
await tapItem("Удалить книгу…");
await p.waitForTimeout(100);
dlg = await modal();
check("«Удалить книгу…» says what goes", dlg?.title === "Удалить книгу" && /Карточка/.test(dlg.text ?? "") && /И конспект/.test(dlg.text ?? "") && /корзину/.test(dlg.text ?? ""), JSON.stringify(dlg));
await inModal((m) => {
	const cb = m.querySelector(".ars-confirm-option input");
	cb.checked = true;
	m.querySelector(".ars-dialog-buttons .mod-warning").click();
});
await p.waitForTimeout(900);
let trashed = await p.evaluate(() => window.__trashed ?? []);
check("with «И конспект»: the card and the outline go", trashed.includes(THIRD) && trashed.includes("03 Resources/Литература/Конспекты/Пётр Петров — Третья (конспект).md"), JSON.stringify(trashed));
page = await lib();
check("…and the book leaves the dashboard", !page.all.includes("Третья"), JSON.stringify(page.all));

// The book being read: its tab closes first, its files go, the outline stays
await p.evaluate(async () => {
	const leaf = app.workspace.newLeaf();
	await plugin.openBook(app.vault.getFileByPath(window.__book), leaf);
	app.workspace.setActiveLeaf(app.workspace.getLeavesOfType("ars-library")[0]);
});
await p.waitForTimeout(2500);
const readersBefore = await p.evaluate(() => app.workspace.getLeavesOfType("ars-reader").filter((l) => l.view.file?.path === window.__book).length);
items = await bookMenu("Светлый град");
await tapItem("Удалить книгу…");
await p.waitForTimeout(100);
dlg = await modal();
check("the book's file and cover are listed", /Файл книги/.test(dlg?.text ?? "") && /Обложка/.test(dlg?.text ?? "") && /КБ/.test(dlg?.text ?? ""), JSON.stringify(dlg));
await p.screenshot({ path: join(out, "obsidian-delete-book.png") });
await inModal((m) => m.querySelector(".ars-dialog-buttons .mod-warning").click());
await p.waitForTimeout(1500);
trashed = await p.evaluate(() => window.__trashed ?? []);
const readersAfter = await p.evaluate(() => app.workspace.getLeavesOfType("ars-reader").filter((l) => l.view.file?.path === window.__book).length);
check("every open tab of the book closes before its files go", readersBefore >= 1 && readersAfter === 0, JSON.stringify({ readersBefore, readersAfter }));
check("card, book and cover deleted; the outline kept", [CARD, BOOK, "06 Other/Archive/Files/Тест Тестов — Светлый град (обложка).jpg"].every((f) => trashed.includes(f))
	&& !trashed.includes("03 Resources/Литература/Конспекты/Тест Тестов — Светлый град (конспект).md")
	&& await p.evaluate(() => !!app.vault.getFileByPath("03 Resources/Литература/Конспекты/Тест Тестов — Светлый град (конспект).md")), JSON.stringify(trashed));
const notices2 = await p.evaluate(() => window.__notices);
check("a notice says the book is deleted", notices2.some((n) => /Светлый град» удалена/.test(n)), notices2.slice(-3).join(" | "));
page = await lib();
check("the dashboard has the books left, on their shelf and in their collection", JSON.stringify([...new Set(page.all)].sort()) === JSON.stringify(["Вторая", "Не открытая"]), JSON.stringify(page.all));

// Off and on again: nothing is registered twice, the library comes back
const reload = await p.evaluate(async () => {
	try {
		plugin.unload();
		await plugin.load();
		await new Promise((r) => setTimeout(r, 50));
		await plugin.openLibrary(app.workspace.newLeaf());
		await new Promise((r) => setTimeout(r, 400));
		return app.workspace.activeLeaf.view.contentEl.querySelector(".ars-lib-title") ? "ok" : "no dashboard";
	} catch (e) {
		return String(e?.stack ?? e);
	}
});
check("the plugin turns off and on again", reload === "ok", reload);

const problems = await p.evaluate(() => window.__errors);
check("nothing failed inside Obsidian's calls", problems.length === 0, problems.join("\n      "));
const notices = await p.evaluate(() => window.__notices);
check("no error notices", !notices.some((n) => /не получилось|ошибка|failed/i.test(n)), notices.join(" | "));
const errors = consoleErrors.filter((e) => !/Failed to load resource/.test(e));
check("no errors in the console", errors.length === 0, errors.join("\n      "));

await browser.close();
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
