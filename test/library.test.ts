// The reading journal, the statistics and the library's note: pure parts, no Obsidian.
import { authorSegments, replaceSegment, sameAuthors, segmentAt, suggestAuthors, type AuthorChoice } from "../src/author-hints";
import { authorKey, authorName, authorNames, findAuthor, groupAuthors, isAuthorLink, likelySame, NO_AUTHOR, surname } from "../src/authors";
import {
	bookmarkLabel, bookmarkLine, bookmarksOf, excerptOf, onPage, pageBounds, parsePlaceUri, placeUri, plainLine, sortBookmarks,
	withBookmark, withoutBookmarks,
} from "../src/bookmarks";
import { localDate } from "../src/dates";
import { colorOf, highlightBlock, highlightsOf, sortHighlights, withHighlight, withHighlightChanged, withoutHighlights, type Highlight } from "../src/highlights";
import { cleanDevice, journalFile, parseJournal, sessionLine, Sitting } from "../src/sessions";
import { canonical, cleanName, renamed, sameName, tidy, toggled } from "../src/collections";
import { sizeText, trashText } from "../src/delete-text";
import { arrange, sessionTime, shelfOf, type Entry } from "../src/library-data";
import { pick, pickAuthors, norm, type UiBook } from "../src/library-ui";
import { baseBlock } from "../src/library-note";
import { skeletonCount } from "../src/outline/doc";
import { minutesText, plural, readingStats, weekStart } from "../src/stats";
import { check, same } from "./check";

// ── journal lines ──
{
	const line = sessionLine({ date: "2026-11-27", time: "14:05", minutes: 33, from: 52, to: 56, link: "Михаил Булгаков — Мастер и Маргарита" });
	same("journal: a sitting in one line", line, "- 2026-11-27 14:05 · 33 мин · 52→56% · [[Михаил Булгаков — Мастер и Маргарита]]");
	const text = [
		"# Мои пометки",
		line,
		"- 2026-11-28 9:30 · 5 мин · 56 -> 57 % · [[Книги/Автор — Книга|Книга]]",
		"- просто заметка",
		"* 2026-11-29 22:01 · 120 мин · 0→14% · [[Автор — Другая#Глава]]",
	].join("\n");
	same("journal: lines read back, notes skipped, aliases and headings dropped", parseJournal(text), [
		{ date: "2026-11-27", time: "14:05", minutes: 33, from: 52, to: 56, link: "Михаил Булгаков — Мастер и Маргарита" },
		{ date: "2026-11-28", time: "09:30", minutes: 5, from: 56, to: 57, link: "Книги/Автор — Книга" },
		{ date: "2026-11-29", time: "22:01", minutes: 120, from: 0, to: 14, link: "Автор — Другая" },
	]);
	same("journal: a note per device and month", journalFile("06 Other/Журнал чтения", "2026-11-27", "iPad"), "06 Other/Журнал чтения/2026-11 iPad.md");
	same("journal: a device name fit for a file name", cleanDevice("  iPad: «мой» / рабочий  "), "iPad «мой» рабочий");
}

// ── a sitting: page turns tell that you are reading ──
{
	const t0 = new Date(2026, 10, 27, 21, 0).getTime();
	const s = new Sitting();
	s.touch(10, t0);
	s.touch(11, t0 + 2 * 60_000);
	s.touch(12, t0 + 4 * 60_000);
	// put down for an hour: only three minutes of it count
	s.touch(13, t0 + 64 * 60_000);
	const r = s.end(t0 + 66 * 60_000);
	same("sitting: pauses count up to 3 minutes, the last page up to 1", r, { date: "2026-11-27", time: "21:00", minutes: 8, from: 10, to: 13 });
	const short = new Sitting();
	short.touch(5, t0);
	short.touch(6, t0 + 15_000);
	check("sitting: less than a minute is not written", short.end(t0 + 20_000) === null);
	check("sitting: nothing open, nothing to end", new Sitting().end() === null);
}

// ── statistics ──
{
	const now = new Date(2026, 10, 27, 20, 0); // Friday, 27 November 2026
	same("week starts on Monday", localDate(weekStart(now)), "2026-11-23");
	const sessions = [
		{ date: "2026-11-27", minutes: 20 }, { date: "2026-11-27", minutes: 15 },
		{ date: "2026-11-26", minutes: 30 }, { date: "2026-11-25", minutes: 10 },
		{ date: "2026-11-23", minutes: 40 }, { date: "2026-11-22", minutes: 25 },
		{ date: "2026-11-01", minutes: 60 }, { date: "2026-10-31", minutes: 90 },
	];
	const books = [
		{ status: "читаю", finished: "" }, { status: "читаю", finished: "" },
		{ status: "дочитал", finished: "2026-11-24" }, { status: "дочитал", finished: "2026-11-10" },
		{ status: "дочитал", finished: "2026-10-30" }, { status: "не начал", finished: "" },
	];
	const st = readingStats(books, sessions, { done: 7, total: 20 }, now);
	check("stats: shelves counted", st.reading === 2 && st.done === 3 && st.notStarted === 1);
	check("stats: this week", st.week.minutes === 115 && st.week.finished === 1, JSON.stringify(st.week));
	check("stats: this month", st.month.minutes === 200 && st.month.finished === 2 && st.month.label === "в ноябре", JSON.stringify(st.month));
	check("stats: days in a row up to today", st.streak === 3 && st.today === 35, String(st.streak));
	same("stats: the week's bars", st.days.map((d) => `${d.label}:${d.minutes}${d.today ? "*" : ""}${d.future ? "-" : ""}`),
		["пн:40", "вт:0", "ср:10", "чт:30", "пт:35*", "сб:0-", "вс:0-"]);
	const morning = readingStats(books, sessions.filter((s) => s.date !== "2026-11-27"), { done: 0, total: 0 }, now);
	check("stats: today not read yet does not break the streak", morning.streak === 2, String(morning.streak));
	same("plural", [1, 2, 5, 11, 21, 22, 25].map((n) => plural(n, "книга", "книги", "книг")), ["книга", "книги", "книг", "книг", "книга", "книги", "книг"]);
	same("minutes in words", [0, 45, 60, 135].map(minutesText), ["0 мин", "45 мин", "1 ч", "2 ч 15 мин"]);
}

// ── chapters with a skeleton ──
{
	const outline = [
		"---", "Книга: \"[[Автор — Книга]]\"", "---",
		"## Глава 1", "- **Тезис**", "  - довод",
		"## Глава 2", "- ",
		"## Глава 3", "",
		"### Часть 3.1", "- не глава, а часть",
		"## Глава 4", "Просто строка",
	].join("\n");
	same("skeleton: chapters with something written under them", skeletonCount(outline), { done: 3, total: 4 });
	same("skeleton: an empty outline", skeletonCount(""), { done: 0, total: 0 });
}

// ── shelves, search, filters ──
{
	const e = (title: string, status: "читаю" | "не начал" | "дочитал", extra: Partial<Entry> = {}): Entry => ({
		id: title, title, author: "Автор", authors: ["Автор"], cover: null, progress: 0, chapter: "", status, collections: [],
		search: norm(`${title} Автор`), hasFile: true, card: {} as Entry["card"], book: null, coverFile: null,
		added: 0, lastRead: 0, started: "", finished: "", ...extra,
	});
	const m = arrange([
		e("Б читаю давно", "читаю", { lastRead: 100 }),
		e("А читаю сейчас", "читаю", { lastRead: 900, collections: ["Алхимия"] }),
		e("Новая", "не начал", { added: 50, collections: ["Алхимия", "Герметизм"] }),
		e("Старая", "не начал", { added: 10 }),
		e("Дочитана давно", "дочитал", { finished: "2026-01-02" }),
		e("Ёлка дочитана", "дочитал", { finished: "2026-11-02", collections: ["Герметизм", " "] }),
	], null);
	same("shelves: reading by last read", m.reading.map((b) => b.title), ["А читаю сейчас", "Б читаю давно"]);
	same("shelves: not started, newest first", m.fresh.map((b) => b.title), ["Новая", "Старая"]);
	same("shelves: finished, last finished first", m.done.map((b) => b.title), ["Ёлка дочитана", "Дочитана давно"]);
	same("collections: the biggest first, empty names dropped", m.collections.map((c) => `${c.name}:${c.books.length}`), ["Алхимия:2", "Герметизм:2"]);
	same("search: «ё» is «е», every word must match", pick(m, "елка ДОЧИТАНА", { kind: "all" }).map((b) => b.title), ["Ёлка дочитана"]);
	same("filter: a collection", pick(m, "", { kind: "collection", name: "Герметизм" }).map((b) => b.title), ["Новая", "Ёлка дочитана"]);
	same("filter: a shelf and a search", pick(m, "давно", { kind: "shelf", shelf: "читаю" }).map((b) => b.title), ["Б читаю давно"]);
	check("shelf of a status", shelfOf("читаю") === "читаю" && shelfOf("дочитал") === "дочитал" && shelfOf(undefined) === "не начал" && shelfOf("хочу") === "не начал");
	const cased = arrange([
		e("Первая", "читаю", { lastRead: 9, collections: ["алхимия"] }),
		e("Вторая", "не начал", { collections: ["Алхимия", "АЛХИМИЯ"] }),
	], null);
	same("collections: one whatever the case, under the name met first", cased.collections.map((c) => `${c.name}:${c.books.length}`), ["алхимия:2"]);
	check("session time", sessionTime("2026-11-27", "14:05") === new Date(2026, 10, 27, 14, 5).getTime());
}

// ── the library's note: a base with the same shelves ──
{
	const b = baseBlock("03 Resources/Литература/Книги");
	check("base: a base code block", b.startsWith("```base\n") && b.endsWith("\n```"));
	check("base: cards of the library", b.includes(`- 'file.inFolder("03 Resources/Литература/Книги")'`) && b.includes(`- 'file.hasProperty("Файл")'`));
	check("base: a view per shelf", ["Читаю", "Не начал", "Дочитал", "Все книги"].every((n) => b.includes(`    name: ${n}\n`)));
	check("base: shelves by status, Cyrillic names in brackets", b.includes(`- 'note["Статус"] == "не начал"'`));
	check("base: covers as pictures", (b.match(/image: note\.Обложка/g) ?? []).length === 4 && b.includes("imageFit: contain"));
	check("base: a folder with a quote stays valid YAML", baseBlock("Мои 'книги'").includes(`- 'file.inFolder("Мои ''книги''")'`));
}

// ── collections: names in the cards ──
{
	same("collections: a name cleaned", cleanName("  Русская   классика "), "Русская классика");
	check("collections: one whatever the case and «ё»", sameName("Ёлки", "елки") && sameName("АЛХИМИЯ", " алхимия ") && !sameName("Алхимия", "Алхимики"));
	same("collections: the library's spelling wins", canonical("алхимия", ["Герметизм", "Алхимия"]), "Алхимия");
	same("collections: a new name stays as typed, cleaned", canonical("  Новая   полка ", ["Алхимия"]), "Новая полка");
	same("collections: in, at the end", toggled(["Алхимия"], "Герметизм", true), ["Алхимия", "Герметизм"]);
	same("collections: in again changes nothing", toggled(["Алхимия"], "алхимия", true), ["Алхимия"]);
	same("collections: out, whatever the case", toggled(["Алхимия", "Герметизм"], "алхимия", false), ["Герметизм"]);
	same("collections: renamed in place", renamed(["Отцы", "Алхимия", "Герметизм"], "алхимия", "Химия"), ["Отцы", "Химия", "Герметизм"]);
	same("collections: renamed into one the card has: kept once", renamed(["Алхимия", "Герметизм"], "Алхимия", "Герметизм"), ["Герметизм"]);
	same("collections: tidy", tidy([" А ", "", "а", "Б"]), ["А", "Б"]);
}

// ── deleting a book: the words ──
{
	same("size: kilobytes", sizeText(740 * 1024), "740 КБ");
	same("size: a tiny file is a kilobyte", sizeText(20), "1 КБ");
	same("size: megabytes with a comma", sizeText(Math.round(2.43 * 1024 * 1024)), "2,4 МБ");
	check("trash: Obsidian's own, the device's, for good", trashText("local").includes(".trash") && trashText("system").includes("корзину устройства") && trashText("none").includes("насовсем"));
}

// ── authors: by surname, one however written, several books a folder ──
{
	same("surname: name first", surname("Лев Толстой"), "Толстой");
	same("surname: initials first", surname("Л. Н. Толстой"), "Толстой");
	same("surname: initials after", surname("Толстой Л. Н."), "Толстой");
	same("surname: initials run together", surname("Толстой Л.Н."), "Толстой");
	same("surname: a particle stays out of it", surname("Антуан де Сент-Экзюпери"), "Сент-Экзюпери");
	same("surname: «мл.» is no surname", surname("Мартин Лютер Кинг мл."), "Кинг");
	same("surname: one name", surname("Платон"), "Платон");
	same("surname: as catalogues write it, with the patronymic last", [surname("Толстой Лев Николаевич"), surname("Ахматова Анна Андреевна")], ["Толстой", "Ахматова"]);
	same("surname: «-вич» of a surname stays a surname", [surname("Владислав Ходасевич"), surname("Адам Мицкевич"), surname("Лев Николаевич Толстой")], ["Ходасевич", "Мицкевич", "Толстой"]);
	same("authors: through a comma or a semicolon, as the form takes them", authorNames(["Илья Ильф, Евгений Петров", " Лев   Толстой ", "А; Б"]), ["Илья Ильф", "Евгений Петров", "Лев Толстой", "А", "Б"]);
	check("authors: one whatever the order of words, the case, «ё» and the dots",
		authorKey("Лев Толстой") === authorKey("толстой лев") && authorKey("Толстой Л.Н.") === authorKey("Толстой Л. Н.")
		&& authorKey("Фёдор Достоевский") === authorKey("Федор Достоевский") && authorKey("Лев Толстой") !== authorKey("Алексей Толстой"));
	const b = (title: string, ...authors: string[]): UiBook => ({
		id: title, title, author: authors.join(", "), authors, cover: null, progress: 0, chapter: "", status: "не начал", collections: [],
		search: norm(`${title} ${authors.join(" ")}`), hasFile: true,
	});
	const books = [
		b("Война и мир", "Лев Толстой"), b("Анна Каренина", "толстой лев"), b("Аэлита", "Алексей Толстой"),
		b("Двенадцать стульев", "Илья Ильф, Евгений Петров"), b("Без подписи"), b("Бесы", "Ф. М. Достоевский", "Ф. М. Достоевский"),
	];
	const authors = groupAuthors(books);
	same("authors: by surname, then the whole name; «Без автора» last", authors.map((a) => `${a.name}:${a.books.length}`),
		["Ф. М. Достоевский:1", "Илья Ильф:1", "Евгений Петров:1", "Алексей Толстой:1", "Лев Толстой:2", `${NO_AUTHOR}:1`]);
	same("authors: an author's books by title", authors.find((a) => a.name === "Лев Толстой")?.books.map((x) => x.title), ["Анна Каренина", "Война и мир"]);
	check("authors: a book of two authors is under both", authors.filter((a) => a.books.some((x) => x.title === "Двенадцать стульев")).length === 2);
	same("authors: found by any spelling", findAuthor(authors, "ТОЛСТОЙ ЛЕВ")?.name, "Лев Толстой");
	same("authors: the books without one", findAuthor(authors, NO_AUTHOR)?.books.map((x) => x.title), ["Без подписи"]);
	const model = { reading: [], fresh: books, done: [], collections: [], authors, stats: null };
	same("authors: a search by name or by a book", pickAuthors(model, "аэлита").map((a) => a.name), ["Алексей Толстой"]);
	same("authors: an author's page lists the books", pick(model, "", { kind: "author", name: "лев толстой" }).map((x) => x.title), ["Анна Каренина", "Война и мир"]);
}

// ── author cards: «Автор» links to them; one person, one name ──
{
	same("author: a link means its card, whatever it shows", ["[[Лев Толстой]]", "[[Авторы/Лев Толстой|Толстой]]", " [[Авторы/Лев Толстой.md]] ", "[[Лев Толстой#Биография]]"].map(authorName),
		["Лев Толстой", "Лев Толстой", "Лев Толстой", "Лев Толстой"]);
	same("author: a plain name stays, the spaces tidied", authorName("  Лев   Толстой "), "Лев Толстой");
	check("author: a link or a plain name", isAuthorLink("[[Лев Толстой]]") && isAuthorLink(" [[Авторы/Лев Толстой|Толстой]] ") && !isAuthorLink("Лев Толстой") && !isAuthorLink("[[Лев]] Толстой"));
	check("author: most likely the same — the initials, the order, the surname alone",
		likelySame("Л. Н. Толстой", "Лев Толстой") && likelySame("Толстой Лев", "Лев Николаевич Толстой") && likelySame("Толстой", "Лев Толстой") && likelySame("толстой л.", "Лев Толстой"));
	check("author: not the same — another first name, another surname",
		!likelySame("Алексей Толстой", "Лев Толстой") && !likelySame("А. Н. Толстой", "Лев Толстой") && !likelySame("Лев Толстов", "Лев Толстой") && !likelySame("", "Лев Толстой")
		&& !likelySame("Иван Петров", "Иван Павлов") && !likelySame("Толстой Лев", "Толстой Алексей") && !likelySame("Лев Толстой", "Лев Гумилёв"));
	check("author: the same in the catalogues' order", likelySame("Толстой Лев Николаевич", "Лев Толстой") && likelySame("Петров Иван", "Иван Петров") && !likelySame("Петров Пётр", "Иван Петров"));

	const known: AuthorChoice[] = [
		{ name: "Лев Толстой", aliases: ["Толстой Л. Н."] }, { name: "Алексей Толстой", aliases: [] },
		{ name: "Фёдор Достоевский", aliases: [] }, { name: "Илья Ильф", aliases: [] },
	];
	const names = (l: AuthorChoice[]) => l.map((a) => a.name);
	same("hints: the field's authors and where each is", authorSegments("Ильф,  Евгений Петров ;"), [
		{ start: 0, end: 4, text: "Ильф" }, { start: 7, end: 21, text: "Евгений Петров" }, { start: 23, end: 23, text: "" },
	]);
	same("hints: the author at the caret", ["Ильф, Пет", "Ильф, Пет"].map((v, i) => segmentAt(v, i ? 2 : v.length).text), ["Пет", "Ильф"]);
	same("hints: the caret after a comma is in the next author", segmentAt("Ильф, ", 6), { start: 6, end: 6, text: "" });
	same("hints: the beginning of a surname", names(suggestAuthors("толс", known)), ["Алексей Толстой", "Лев Толстой"]);
	same("hints: the beginnings of the words, in any order, «ё» or «е»", names(suggestAuthors("т лев", known)).concat(names(suggestAuthors("федор", known))), ["Лев Толстой", "Фёдор Достоевский"]);
	same("hints: by another spelling of the card", names(suggestAuthors("Толстой Л. Н", known)), ["Лев Толстой"]);
	same("hints: one letter is too little; a name typed in full needs none", [suggestAuthors("т", known).length, suggestAuthors("лев толстой", known).length], [0, 0]);
	same("hints: an author already in the field is not offered", names(suggestAuthors("толс", known, ["толстой лев"])), ["Алексей Толстой"]);
	same("hints: a name from the file most likely a known one", names(sameAuthors("Л. Толстой", known)), ["Лев Толстой"]);
	same("hints: …also in the catalogues' order", names(sameAuthors("Толстой Лев Николаевич", known)), ["Лев Толстой"]);
	same("hints: a surname alone — each known author of it", names(sameAuthors("Толстой", known)), ["Алексей Толстой", "Лев Толстой"]);
	same("hints: a known spelling needs no hint", [sameAuthors("Толстой Л.Н.", known).length, sameAuthors("лев толстой", known).length, sameAuthors("Евгений Петров", known).length], [0, 0, 0]);
	const at = (v: string, caret: number) => segmentAt(v, caret);
	same("hints: the author replaced, the rest kept", replaceSegment("Ильф,толс", at("Ильф,толс", 9), "Лев Толстой"), { value: "Ильф, Лев Толстой", caret: 17 });
	same("hints: …in the middle, the caret after it", replaceSegment("Ильф, Л. Толстой, Петров", at("Ильф, Л. Толстой, Петров", 8), "Лев Толстой"), { value: "Ильф, Лев Толстой, Петров", caret: 17 });
	same("hints: an empty place after a comma filled", replaceSegment("Ильф, ", at("Ильф, ", 6), "Евгений Петров"), { value: "Ильф, Евгений Петров", caret: 20 });
}

// ── bookmarks: lines in the card ──
{
	const cfi = "epubcfi(/6/14!/4/2/10/1:0)";
	const uri = placeUri("a1b2", cfi);
	check("bookmark: the address has no bracket Markdown would stop at", !/[()[\] ]/.test(uri) && uri.startsWith("obsidian://ars-reader?book=a1b2&at=epubcfi%28"), uri);
	same("bookmark: the address read back", parsePlaceUri(uri), { book: "a1b2", at: cfi });
	same("bookmark: not a place", parsePlaceUri("obsidian://ars-reader?book=a1b2&at=глава"), null);
	same("bookmark: text that Markdown leaves alone", plainLine(" Глава [1]\n *важное* #тег ^id $x$ "), "Глава (1) важное тег id x");
	same("bookmark: a label", bookmarkLabel("Глава 3. Тайна", "42%"), "Глава 3. Тайна · 42%");
	same("bookmark: a label without a chapter", bookmarkLabel("", "стр. 12"), "стр. 12");
	same("bookmark: the first words, cut at a word", excerptOf("Он вошёл в комнату и увидел, что свеча на столе догорела, а письмо исчезло без следа навсегда", 40), "Он вошёл в комнату и увидел, что свеча…");
	same("bookmark: a short page as it is", excerptOf("  Конец.  "), "Конец.");
	same("bookmark: the book's own «…» at the cut stays single", excerptOf("Светлый двор видел тихий хлеб свеча порог колокол… Дальний дорога", 50), "Светлый двор видел тихий хлеб свеча порог колокол…");
	const line = bookmarkLine("a1b2", { cfi, label: "Глава 3 · 42%", excerpt: "Он вошёл" });
	same("bookmark: one line", line, `- [Глава 3 · 42%](${uri}) «Он вошёл»`);
	const other = bookmarkLine("a1b2", { cfi: "epubcfi(/6/8!/4/2/1:0)", label: "Глава 1 · 5%", excerpt: "" });
	const card = "![[Обложка.jpg|180]]\n\n> [!abstract] Аннотация\n> О книге\n\nМои записи.\n";
	const one = withBookmark(card, line);
	same("bookmark: the first one makes «## Закладки» at the end", one, `${card}\n## Закладки\n\n${line}\n`);
	same("bookmark: read back", bookmarksOf(one), [{ cfi, label: "Глава 3 · 42%", excerpt: "Он вошёл" }]);
	const two = withBookmark(one, other);
	same("bookmark: the next one under it", bookmarksOf(two).map((x) => x.label), ["Глава 3 · 42%", "Глава 1 · 5%"]);
	same("bookmark: an empty card", withBookmark("", line), `## Закладки\n\n${line}\n`);
	const later = "## Закладки\n\n" + line + "\n\n## Мысли\n\nтекст\n";
	same("bookmark: a section with your heading after it", withBookmark(later, other), `## Закладки\n\n${line}\n${other}\n\n## Мысли\n\nтекст\n`);
	same("bookmark: an empty section", withBookmark("## Закладки\n## Мысли\n", line), `## Закладки\n\n${line}\n\n## Мысли\n`);
	same("bookmark: only the section counts", bookmarksOf(`${line}\n\n## Мысли\n${other}\n`), []);
	const renamed = two.replace("[Глава 1 · 5%]", "[Где про свечу]");
	same("bookmark: a name given in the card", bookmarksOf(renamed)[1].label, "Где про свечу");
	same("bookmark: taken out, the rest stays", withoutBookmarks(two, new Set([cfi])), `${card}\n## Закладки\n\n${other}\n`);
	same("bookmark: the last one out, the heading goes too", withoutBookmarks(one, new Set([cfi])), card);
	same("bookmark: lines written under a bookmark go with it", withoutBookmarks(`## Закладки\n\n${line}\n  - важно\n${other}\n`, new Set([cfi])), `## Закладки\n\n${other}\n`);
	same("bookmark: your own text keeps the section", withoutBookmarks(`## Закладки\n\n${line}\n\nЕщё вернуться к главе 5.\n`, new Set([cfi])), "## Закладки\n\nЕщё вернуться к главе 5.\n");
	same("bookmark: a place that is not there changes nothing", withoutBookmarks(two, new Set(["epubcfi(/6/2!/4)"])), two);
	same("bookmark: between your headings", withoutBookmarks(`## Мысли\nа\n\n## Закладки\n\n${line}\n\n## Ещё\nб\n`, new Set([cfi])), "## Мысли\nа\n\n## Ещё\nб\n");
	same("bookmarks: in the order of the book", sortBookmarks([{ cfi, label: "b", excerpt: "" }, { cfi: "epubcfi(/6/8!/4/2/1:0)", label: "a", excerpt: "" }]).map((x) => x.label), ["a", "b"]);
	const page = pageBounds("epubcfi(/6/14!/4,/2/10/1:0,/2/20/1:15)");
	same("page: where it starts and ends", page, { start: "epubcfi(/6/14!/4/2/10/1:0)", end: "epubcfi(/6/14!/4/2/20/1:15)" });
	check("page: a bookmark at its start is on it", !!page && onPage(cfi, page.start, page.end));
	check("page: one in the middle too (bigger letters)", !!page && onPage("epubcfi(/6/14!/4/2/12/1:40)", page.start, page.end));
	check("page: the next page's start is not", !!page && !onPage("epubcfi(/6/14!/4/2/20/1:15)", page.start, page.end) && !onPage("epubcfi(/6/16!/4/2/1:0)", page.start, page.end));
	check("page: a page before is not", !!page && !onPage("epubcfi(/6/12!/4/2/1:0)", page.start, page.end));
	check("page: a PDF page is one place", onPage("epubcfi(/6/8)", "epubcfi(/6/8)", "epubcfi(/6/8)") && !onPage("epubcfi(/6/10)", "epubcfi(/6/8)", "epubcfi(/6/8)"));
	check("page: a place that cannot be read is on no page", !onPage("глава", "epubcfi(/6/8)", "epubcfi(/6/8)"));
}

// ── highlights: callouts in the card ──
{
	const fp = "a1b2";
	const h = (cfi: string, text: string, extra: Partial<Highlight> = {}): Highlight => ({ cfi, color: "жёлтый", text, note: "", label: "Глава 1 · 5%", ...extra });
	const one = h("epubcfi(/6/14!/4/2/10,/1:0,/1:20)", "Он вошёл в комнату.");
	const block = highlightBlock(fp, one);
	check("highlight: a callout with the colour, the link to the place and the words",
		block[0].startsWith("> [!quote|жёлтый] [Глава 1 · 5%](obsidian://ars-reader?book=a1b2&at=epubcfi%28") && block[1] === "> Он вошёл в комнату." && block.length === 2, JSON.stringify(block));
	same("highlight: Markdown in the words stays words", highlightBlock(fp, h("epubcfi(/6/4!/4/2/1:0)", "- #тег *звёзды* [[ссылка]] $5\n\n1. пункт"))
		.slice(1), ["> \\- \\#тег \\*звёзды\\* \\[\\[ссылка\\]\\] \\$5", "> 1\\. пункт"]);
	same("highlight: read back as it was", highlightsOf(withHighlight("", fp, h("epubcfi(/6/4!/4/2/1:0)", "- #тег *звёзды* [[ссылка]] $5\n\n1. пункт"))).map((x) => x.text),
		["- #тег *звёзды* [[ссылка]] $5\n1. пункт"]);
	const card = "![[Обложка.jpg|180]]\n\nМои записи.\n";
	const first = withHighlight(card, fp, one);
	same("highlight: the first one makes «## Выделения» at the end", first, `${card}\n## Выделения\n\n${block.join("\n")}\n`);
	same("highlight: read back", highlightsOf(first), [one]);
	const later = h("epubcfi(/6/16!/4/2/1:0)", "Позже в книге.", { color: "синий", note: "Мысль.\n\nВторая мысль." });
	const earlier = h("epubcfi(/6/8!/4/2/1:0)", "Раньше в книге.", { color: "зелёный" });
	const three = withHighlight(withHighlight(first, fp, later), fp, earlier);
	same("highlight: in the order of the book, whatever order they were made in", highlightsOf(three).map((x) => x.text), ["Раньше в книге.", "Он вошёл в комнату.", "Позже в книге."]);
	same("highlight: a note of two paragraphs", highlightsOf(three)[2].note, "Мысль.\n\nВторая мысль.");
	check("highlight: callouts parted by an empty line", !/^>.*\n>\s*\[!quote/m.test(three), three);
	const changed = withHighlightChanged(three, fp, one.cfi, { color: "розовый", note: "Заметка на полях." });
	same("highlight: colour and note changed in place", highlightsOf(changed).map((x) => `${x.color}:${x.note}`), ["зелёный:", "розовый:Заметка на полях.", "синий:Мысль.\n\nВторая мысль."]);
	same("highlight: a name given in the card stays", highlightsOf(changed.replace("[Глава 1 · 5%]", "[Про свечу]"))[0].label, "Про свечу");
	same("highlight: taken out, the rest stays", highlightsOf(withoutHighlights(three, new Set([one.cfi]))).map((x) => x.text), ["Раньше в книге.", "Позже в книге."]);
	check("highlight: …without empty lines left behind", !/\n\n\n/.test(withoutHighlights(three, new Set([one.cfi]))), withoutHighlights(three, new Set([one.cfi])));
	same("highlight: the last one out, the heading goes too", withoutHighlights(first, new Set([one.cfi])), card);
	const marked = "## Мысли\nа\n\n## Закладки\n\n- [Глава 1 · 5%](obsidian://ars-reader?book=a1b2&at=epubcfi%28%2F6%2F4%29)\n";
	same("highlight: the section goes before the bookmarks", withHighlight(marked, fp, one), `## Мысли\nа\n\n## Выделения\n\n${block.join("\n")}\n\n## Закладки\n\n- [Глава 1 · 5%](obsidian://ars-reader?book=a1b2&at=epubcfi%28%2F6%2F4%29)\n`);
	same("highlight: …and out again, the card as it was", withoutHighlights(withHighlight(marked, fp, one), new Set([one.cfi])), marked);
	same("highlight: a colour word as written, or yellow", [colorOf("Зелёный"), colorOf("зеленый"), colorOf("лиловый")], ["зелёный", "зелёный", "жёлтый"]);
	same("highlights: in the order of the book", sortHighlights([later, earlier, one]).map((x) => x.text), ["Раньше в книге.", "Он вошёл в комнату.", "Позже в книге."]);
	same("highlight: a callout of yours with no link is no highlight", highlightsOf("## Выделения\n\n> [!quote] Просто цитата\n> текст\n"), []);
}
