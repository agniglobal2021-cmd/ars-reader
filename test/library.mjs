// The dashboard in Chromium: what it shows and what taps do, with screenshots in test/out/.
// With Obsidian's own stylesheet and the Ars Memoria theme it looks as on the device:
//   OBSIDIAN_CSS=/path/to/app.css THEME_CSS=/path/to/theme.css npm run test:library
import esbuild from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "test/out");
const site = join(out, "library-site");
rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
await esbuild.build({
	entryPoints: [join(root, "test/library-stand.ts")],
	bundle: true,
	format: "iife",
	platform: "browser",
	target: "es2022",
	outfile: join(site, "stand.js"),
	logLevel: "warning",
});
copyFileSync(join(root, "styles.css"), join(site, "styles.css"));
const extra = [];
for (const [env, name] of [["OBSIDIAN_CSS", "app.css"], ["THEME_CSS", "theme.css"]]) {
	const path = process.env[env];
	if (path && existsSync(path)) {
		copyFileSync(path, join(site, name));
		extra.push(name);
	}
}
const page = (cls) => `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${extra.map((f) => `<link rel="stylesheet" href="${f}">`).join("\n")}
<link rel="stylesheet" href="styles.css">
<style>html,body{margin:0;height:100%}.app-container,.workspace-leaf{position:fixed!important;inset:0}.workspace-leaf-content{position:absolute;inset:0;display:flex;flex-direction:column}.view-content{flex:1 1 auto;min-height:0}</style>
</head><body class="${cls}"><div class="app-container"><div class="workspace-leaf mod-active">
<div class="workspace-leaf-content" data-type="ars-library"><div class="view-content ars-library"></div></div>
</div></div><script src="stand.js"></script></body></html>`;
writeFileSync(join(site, "tablet.html"), page("theme-light is-mobile is-tablet"));
writeFileSync(join(site, "phone.html"), page("theme-light is-mobile is-phone"));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((req, res) => {
	const path = join(site, decodeURIComponent(new URL(req.url, "http://x").pathname));
	try {
		const body = readFileSync(path);
		res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
		res.end(body);
	} catch {
		res.writeHead(404);
		res.end();
	}
}).listen(0);
const base = `http://localhost:${server.address().port}`;
const browser = await chromium.launch();
const results = [];
const errors = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });
const S = (p, fn, ...args) => p.evaluate(([fn, args]) => window.S[fn](...args), [fn, args]);
const shot = (p, name) => p.screenshot({ path: join(out, `${name}.png`) });

async function open(options, file, label) {
	const context = await browser.newContext(options);
	const p = await context.newPage();
	p.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
	await p.goto(`${base}/${file}`);
	await p.waitForFunction(() => window.S);
	await S(p, "mount");
	await p.waitForTimeout(300);
	return p;
}

{
	const p = await open({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true }, "tablet.html", "ipad");
	check("library: «Читаю сейчас» shows the last read book", (await S(p, "texts", ".ars-lib-hero-title"))[0] === "Мастер и Маргарита");
	check("library: the other books being read on their shelf", (await S(p, "count", '[data-shelf="reading"] .ars-lib-book')) === 2);
	check("library: shelves and collections in rows", (await S(p, "texts", ".ars-lib-shelf .ars-lib-section-title")).join("|") === "Читаю|Не начал|Дочитал|Отцы церкви|Герметизм|Алхимия|Русская классика",
		(await S(p, "texts", ".ars-lib-shelf .ars-lib-section-title")).join("|"));
	check("library: statistics", (await S(p, "texts", ".ars-lib-stat-value")).join("|") === "3|3|34/120|2 ч 43 мин|4 ч 28 мин|5", (await S(p, "texts", ".ars-lib-stat-value")).join("|"));
	check("library: a week of bars", (await S(p, "count", ".ars-lib-day")) === 7);
	check("library: books without a picture get a drawn cover", (await S(p, "count", ".ars-lib-cover.is-drawn")) > 0);
	check("library: nothing sticks out", (await S(p, "overflow")).length === 0, JSON.stringify(await S(p, "overflow")));
	await shot(p, "20-library-ipad");
	await S(p, "theme", true);
	await p.waitForTimeout(150);
	await shot(p, "21-library-ipad-dark");
	await S(p, "theme", false);

	await S(p, "search", "достоевский");
	check("library: search by author", (await S(p, "texts", ".ars-lib-results .ars-lib-book-title")).join("|") === "Братья Карамазовы|Записки из подполья",
		(await S(p, "texts", ".ars-lib-results .ars-lib-book-title")).join("|"));
	await S(p, "search", "скрижаль");
	check("library: search by title", (await S(p, "texts", ".ars-lib-results .ars-lib-book-title")).join("|") === "Изумрудная скрижаль");
	await S(p, "search", "");
	await S(p, "chip", "Алхимия");
	check("library: filter by collection", (await S(p, "count", ".ars-lib-results .ars-lib-book")) === 3);
	await shot(p, "22-library-ipad-collection");
	await S(p, "chip", "Алхимия");
	check("library: the same chip again shows everything", (await S(p, "count", ".ars-lib-hero")) === 1);
	await S(p, "chip", "Дочитал");
	check("library: a shelf as a grid", (await S(p, "count", ".ars-lib-results .ars-lib-book")) === 3);
	await S(p, "chip", "Все");

	// Collections: made, managed and found where a finger looks for them
	const chips = await S(p, "texts", ".ars-lib-chip");
	check("library: «＋ Коллекция» ends the chips", chips.at(-1) === "Коллекция" && (await S(p, "count", ".ars-lib-chip.is-add")) === 1, chips.join("|"));
	check("library: «⋯» by every collection's row", (await S(p, "count", '.ars-lib-shelf[data-shelf^="c:"] .ars-lib-more')) === 4
		&& (await S(p, "count", '.ars-lib-shelf:not([data-shelf^="c:"]) .ars-lib-more')) === 0);
	await S(p, "addChip");
	await S(p, "more", 0);
	await S(p, "chipMenu", "Алхимия");
	check("library: a long press on a collection's chip asks what to do, and does not filter", (await S(p, "active")).join() === "Все", (await S(p, "active")).join());
	await S(p, "chip", "Алхимия");
	check("library: a collection's page has its buttons", (await S(p, "texts", ".ars-lib-collection-tools button")).join("|") === "Добавить книги|Переименовать|Удалить коллекцию",
		(await S(p, "texts", ".ars-lib-collection-tools button")).join("|"));
	await shot(p, "22b-library-collection-tools");
	for (const what of ["books", "rename", "delete"]) await S(p, "tool", what);
	await S(p, "chip", "Дочитал");
	check("library: a shelf has no collection buttons", (await S(p, "count", ".ars-lib-collection-tools")) === 0);
	await S(p, "chip", "Все");
	await S(p, "showCollection", "Новая");
	check("library: a collection just made shows at once, while its cards are written",
		(await S(p, "texts", ".ars-lib-results .ars-lib-section-title"))[0] === "Новая" && (await S(p, "texts", ".ars-lib-nothing"))[0] === "Записываю…");
	await S(p, "remodel");
	check("library: …and is not dropped by a redraw that is too early", (await S(p, "filter")) === JSON.stringify({ kind: "collection", name: "Новая" }), await S(p, "filter"));
	await S(p, "chip", "Все");
	const managed = await S(p, "calls");
	check("library: the collection buttons and menus do what they say",
		["newCollection", "collectionMenu:Отцы церкви", "collectionMenu:Алхимия", "collection:Алхимия:books", "collection:Алхимия:rename", "collection:Алхимия:delete"]
			.every((c, i) => managed[i] === c), managed.join(", "));
	await S(p, "clearCalls");

	// Authors: every one by surname; one with several books is a folder
	const withAuthors = await S(p, "texts", ".ars-lib-chip");
	check("library: «Авторы» right after «Все», with their number", withAuthors[1] === "Авторы12", withAuthors.join("|"));
	await S(p, "chip", "Авторы");
	const tiles = await S(p, "authorTiles");
	const AUTHORS = ["Блаженный Августин", "Иоганн Валентин Андреэ", "Дионисий Ареопагит", "Игнатий Брянчанинов", "Михаил Булгаков",
		"папка Фёдор Достоевский", "Илья Ильф", "Иоанн Лествичник", "Михаэль Майер", "Евгений Петров", "Сост. Никодим Святогорец", "папка Гермес Трисмегист"];
	check("library: the authors by surname, several books make a folder", tiles.join("|") === AUTHORS.join("|"), tiles.join("|"));
	check("library: a folder shows its books' covers in a stack", (await S(p, "count", '.ars-lib-folder[data-author="Гермес Трисмегист"] .ars-lib-stack .ars-lib-cover')) === 2);
	check("library: the authors' page fits", (await S(p, "overflow")).length === 0, JSON.stringify(await S(p, "overflow")));
	await shot(p, "22c-library-authors");
	await S(p, "folder", "Фёдор Достоевский");
	check("library: a folder opens the author's books",
		(await S(p, "texts", ".ars-lib-results .ars-lib-section-title"))[0] === "Фёдор Достоевский"
		&& (await S(p, "texts", ".ars-lib-results .ars-lib-book-title")).join("|") === "Братья Карамазовы|Записки из подполья",
		(await S(p, "texts", ".ars-lib-results .ars-lib-book-title")).join("|"));
	check("library: …with «Авторы» still pressed and the way back", (await S(p, "active")).join() === "Авторы" && (await S(p, "texts", ".ars-lib-back"))[0] === "← Все авторы");
	await shot(p, "22d-library-author");
	await S(p, "back");
	check("library: «← Все авторы» goes back to the authors", (await S(p, "filter")) === JSON.stringify({ kind: "authors" }), await S(p, "filter"));
	await S(p, "folder", "Гермес Трисмегист");
	await S(p, "chip", "Авторы");
	check("library: from a folder, «Авторы» leads back to every author", (await S(p, "filter")) === JSON.stringify({ kind: "authors" }), await S(p, "filter"));
	await S(p, "search", "трисмегист");
	check("library: the search finds authors", (await S(p, "authorTiles")).join("|") === "папка Гермес Трисмегист", (await S(p, "authorTiles")).join("|"));
	await S(p, "search", "стульев");
	check("library: …and by a book of theirs; a book of two authors is under both", (await S(p, "authorTiles")).join("|") === "Илья Ильф|Евгений Петров", (await S(p, "authorTiles")).join("|"));
	await S(p, "search", "");
	await S(p, "tapFirst", ".ars-lib-authors .ars-lib-book:not(.ars-lib-folder)");
	check("library: an author with one book is that book: a tap opens it", (await S(p, "calls"))[0] === "open:Исповедь", (await S(p, "calls")).join(", "));
	await S(p, "showAuthor", "достоевский фёдор");
	check("library: an author's page found whatever the spelling", (await S(p, "texts", ".ars-lib-results .ars-lib-section-title"))[0] === "Фёдор Достоевский");
	await S(p, "chip", "Авторы");
	await S(p, "chip", "Авторы");
	check("library: «Авторы» again shows everything", (await S(p, "count", ".ars-lib-hero")) === 1);
	await S(p, "clearCalls");

	// Portraits: on top of the author's folder; an author of one book with a portrait is a folder too
	await S(p, "portraits", { "Гермес Трисмегист": 30, "Михаил Булгаков": 200, "Михаэль Майер": "broken" });
	await S(p, "chip", "Авторы");
	await p.waitForTimeout(200);
	const withPortraits = await S(p, "authorTiles");
	check("library: an author with a portrait is a folder, even with one book",
		withPortraits.includes("папка Михаил Булгаков") && withPortraits.includes("папка Михаэль Майер") && withPortraits.includes("Блаженный Августин"), withPortraits.join("|"));
	check("library: the portrait lies on top, the books' covers under it",
		(await S(p, "count", '.ars-lib-folder.has-portrait[data-author="Гермес Трисмегист"] .ars-lib-stack > .is-layer-0.is-portrait img')) === 1
		&& (await S(p, "count", '.ars-lib-folder[data-author="Гермес Трисмегист"] .ars-lib-stack > .ars-lib-cover')) === 3);
	check("library: a portrait that does not load becomes the initials",
		(await S(p, "texts", '.ars-lib-folder[data-author="Михаэль Майер"] .is-portrait .ars-lib-monogram'))[0] === "ММ",
		JSON.stringify(await S(p, "texts", '.ars-lib-folder[data-author="Михаэль Майер"] .is-portrait')));
	check("library: the authors' page with portraits fits", (await S(p, "overflow")).length === 0, JSON.stringify(await S(p, "overflow")));
	await shot(p, "22e-library-portraits");
	await S(p, "folderMenu", "Гермес Трисмегист");
	await S(p, "folder", "Гермес Трисмегист");
	check("library: the tap that ends a long press does not open the folder", (await S(p, "filter")) === JSON.stringify({ kind: "authors" }), await S(p, "filter"));
	await S(p, "folder", "Гермес Трисмегист");
	check("library: an author's page shows the portrait and the number of books",
		(await S(p, "count", ".ars-lib-author-head .is-portrait img")) === 1 && (await S(p, "texts", ".ars-lib-author-info .ars-lib-muted"))[0] === "2 книги",
		JSON.stringify(await S(p, "texts", ".ars-lib-author-info")));
	check("library: …and offers to change it, and the author's card",
		(await S(p, "texts", ".ars-lib-author-head .ars-lib-button")).join("|") === "Сменить портрет|Карточка автора", (await S(p, "texts", ".ars-lib-author-head .ars-lib-button")).join("|"));
	await shot(p, "22f-library-author-portrait");
	await S(p, "authorTool", "portrait");
	await S(p, "authorTool", "card");
	await S(p, "showAuthor", "Фёдор Достоевский");
	check("library: without a portrait, the initials and «Портрет…»",
		(await S(p, "texts", ".ars-lib-author-head .ars-lib-monogram"))[0] === "ФД" && (await S(p, "texts", ".ars-lib-author-head .ars-lib-button"))[0] === "Портрет…",
		JSON.stringify(await S(p, "texts", ".ars-lib-author-head")));
	const asked = await S(p, "calls");
	check("library: a long press on an author, the buttons of the author's page",
		asked.join(", ") === "authorMenu:Гермес Трисмегист, author:Гермес Трисмегист:portrait, author:Гермес Трисмегист:card", asked.join(", "));
	await S(p, "portraits", {});
	await S(p, "chip", "Все");
	await S(p, "clearCalls");

	await S(p, "tapFirst", '[data-shelf="fresh"] .ars-lib-book');
	await S(p, "press", '[data-shelf="done"] .ars-lib-book', 600);
	await S(p, "tapFirst", ".ars-lib-continue");
	await S(p, "tapFirst", ".ars-lib-add");
	const calls = await S(p, "calls");
	check("library: a tap opens the book", calls[0] === "open:Изумрудная скрижаль", calls.join(", "));
	check("library: a long press asks what to do, and does not open", calls[1] === "menu:Исповедь" && calls[2] !== "open:Исповедь", calls.join(", "));
	check("library: «Продолжить» opens the current book", calls[2] === "open:Мастер и Маргарита", calls.join(", "));
	check("library: «Добавить книгу»", calls[3] === "add", calls.join(", "));
	await p.context().close();
}
{
	const p = await open({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: true }, "tablet.html", "ipad-portrait");
	check("library portrait: nothing sticks out", (await S(p, "overflow")).length === 0, JSON.stringify(await S(p, "overflow")));
	await shot(p, "23-library-ipad-portrait");
	await p.context().close();
}
{
	const p = await open({ ...devices["iPhone 13"] }, "phone.html", "iphone");
	check("library iphone: nothing sticks out", (await S(p, "overflow")).length === 0, JSON.stringify(await S(p, "overflow")));
	await shot(p, "24-library-iphone");
	await p.mouse.wheel(0, 700);
	await p.evaluate(() => document.querySelector(".ars-lib-scroll").scrollTo(0, 640));
	await p.waitForTimeout(150);
	await shot(p, "25-library-iphone-shelves");
	await S(p, "theme", true);
	await p.evaluate(() => document.querySelector(".ars-lib-scroll").scrollTo(0, 0));
	await p.waitForTimeout(150);
	await shot(p, "26-library-iphone-dark");
	check("library iphone: «Авторы» is on screen without scrolling the row", await p.evaluate(() => {
		const c = [...document.querySelectorAll(".ars-lib-chip")].find((x) => x.firstElementChild?.textContent === "Авторы");
		return !!c && c.getBoundingClientRect().right <= innerWidth;
	}));
	await S(p, "chip", "Авторы");
	await p.waitForTimeout(150);
	check("library iphone: the authors' page fits", (await S(p, "overflow")).length === 0, JSON.stringify(await S(p, "overflow")));
	await shot(p, "26b-library-iphone-authors");
	await S(p, "scrollTo", 400);
	const y = await S(p, "scrollTop");
	await S(p, "folder", "Гермес Трисмегист");
	const inside = await S(p, "scrollTop");
	await S(p, "back");
	check("library iphone: a folder opens at its top, back from it the authors are where you left them", y > 0 && inside === 0 && (await S(p, "scrollTop")) === y,
		JSON.stringify({ y, inside, back: await S(p, "scrollTop") }));
	await S(p, "portraits", { "Гермес Трисмегист": 30, "Михаил Булгаков": 200 });
	await S(p, "scrollTo", 0);
	await p.waitForTimeout(150);
	await shot(p, "26c-library-iphone-portraits");
	await S(p, "folder", "Гермес Трисмегист");
	await p.waitForTimeout(150);
	check("library iphone: an author's page fits", (await S(p, "overflow")).length === 0 && await p.evaluate(() => {
		const head = document.querySelector(".ars-lib-author-head");
		return !!head && [...head.querySelectorAll("button")].every((b) => b.getBoundingClientRect().right <= innerWidth);
	}), JSON.stringify(await S(p, "overflow")));
	await shot(p, "26d-library-iphone-author");
	await S(p, "portraits", {});
	await S(p, "mount", "empty");
	await p.waitForTimeout(100);
	check("library: an empty library says so and offers to add", (await S(p, "count", ".ars-lib-empty .ars-lib-button")) === 1);
	await shot(p, "27-library-empty");
	await p.context().close();
}

await browser.close();
server.close();
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${r.ok || !r.detail ? "" : ` — ${r.detail}`}`);
if (errors.length) console.log(`page errors:\n  ${errors.join("\n  ")}`);
console.log(`\n${results.length - failed.length}/${results.length} passed${extra.length ? ` (with ${extra.join(", ")})` : ""}`);
process.exit(failed.length || errors.length ? 1 : 0);
