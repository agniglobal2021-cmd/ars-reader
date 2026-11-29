// Authors of the library: each name once, sorted by surname, with the books under it. A book by two
// authors is under both. Names come from the cards' «Автор», as written there.

import type { UiBook } from "./library-ui";

export interface UiAuthor {
	name: string;
	/** By title. */
	books: UiBook[];
	/** The books with no author at all. */
	none?: boolean;
	/** Address of the portrait from the author's card. */
	portrait?: string | null;
}

export const NO_AUTHOR = "Без автора";

const fold = (s: string) => s.toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ").trim();

/** «Л.», «А.С.», «Дж.», «мл.», a lone capital: initials and the like, not a surname. */
const isInitial = (w: string) => /^(?:\p{L}{1,3}\.)+$/u.test(w) || /^\p{Lu}$/u.test(w);

/**
 * The author a value of «Автор» means: a link means its card, whatever it shows —
 * «[[Авторы/Лев Толстой|Толстой]]» and «[[Лев Толстой]]» are «Лев Толстой». A plain name stays.
 */
export function authorName(value: string): string {
	const m = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/.exec(value);
	if (!m) return value.replace(/\s+/g, " ").trim();
	return (m[1].split("/").pop() ?? "").replace(/\.md$/i, "").replace(/\s+/g, " ").trim();
}

/** «Автор» of a card is a link to the author's card, or a plain name of an older card. */
export const isAuthorLink = (value: string) => /^\s*\[\[[^\]]+\]\]\s*$/.test(value);

/** Several authors in one value, as the form takes them: through a comma or a semicolon. */
export function authorNames(values: readonly string[]): string[] {
	return values.flatMap((v) => v.split(/\s*[,;]\s*/)).map((a) => a.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** «мл.», «ст.», «Jr.», «III» after a name. */
const isSuffix = (w: string) => /^(?:мл|ст|jr|sr)\.?$/i.test(w) || /^[IVX]{2,}$/.test(w);

/** «Николаевич», «Андреевна», «Ильич», «Ильинична»: a patronymic. */
const isPatronymic = (w: string) => /(?:[оеё]вич|ьич|[оеё]вна|ична)$/iu.test(w);

/**
 * The surname a name sorts by: «Лев Толстой», «Л. Н. Толстой», «Толстой Л. Н.» and
 * «Толстой Лев Николаевич» → «Толстой».
 */
export function surname(name: string): string {
	const all = name.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
	const words = all.length > 1 ? all.filter((w, i) => i === 0 || !isSuffix(w)) : all;
	if (!words.length) return "";
	const real = words.filter((w) => !isInitial(w));
	if (!real.length) return words[words.length - 1];
	// «Толстой Лев Николаевич», as catalogues write it: the patronymic last, the surname first
	if (words.length === 3 && real.length === 3 && isPatronymic(words[2]) && !isPatronymic(words[1])) return words[0];
	// «Толстой Л. Н.»: the initials come after the surname
	return isInitial(words[words.length - 1]) ? real[0] : real[real.length - 1];
}

/**
 * One author however the name is written: «Лев Толстой» and «толстой лев» are one,
 * «Толстой Л.Н.» and «Толстой Л. Н.» too.
 */
export function authorKey(name: string): string {
	return fold(name).replace(/\./g, " ").split(" ").filter(Boolean).sort().join(" ");
}

const sortKey = (name: string) => `${fold(surname(name))} ${fold(name)}`;

/** First letters of the names besides the surname: «Лев Николаевич Толстой» → «лн». */
function givenInitials(name: string, last = fold(surname(name))): string {
	return fold(name).replace(/\./g, " ").split(" ").filter((w) => w && w !== last).map((w) => w[0]).join("");
}

/** Where a name may have its surname: the word it sorts by, and the first one, for «Толстой Лев». */
function surnames(name: string): string[] {
	const words = name.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
	const s = fold(surname(name));
	const first = words.length > 1 && !isInitial(words[0]) ? fold(words[0]) : s;
	return first === s ? [s] : [s, first];
}

/**
 * Most likely the same person written another way: one surname, and the first name's letter the
 * same where both have it. «Л. Н. Толстой», «Толстой Лев», «Толстой» and «Лев Толстой» are; «Алексей
 * Толстой» and «Лев Толстой» are not, nor «Иван Петров» and «Иван Павлов».
 */
export function likelySame(a: string, b: string): boolean {
	const sa = fold(surname(a));
	const sb = fold(surname(b));
	if (!sa || !sb) return false;
	// The surname of one is a word where the other may have its surname
	const tries = [...new Set([surnames(b).includes(sa) ? sa : "", surnames(a).includes(sb) ? sb : ""])].filter(Boolean);
	return tries.some((s) => {
		const ia = givenInitials(a, s);
		const ib = givenInitials(b, s);
		return !ia || !ib || ia[0] === ib[0];
	});
}

/** The author the dashboard's filter means: by name, whatever the spelling. */
export function findAuthor(authors: readonly UiAuthor[], name: string): UiAuthor | undefined {
	if (name === NO_AUTHOR) return authors.find((a) => a.none);
	const key = authorKey(name);
	return authors.find((a) => !a.none && authorKey(a.name) === key);
}

/** Every author of the books, by surname; under each, the books by title. «Без автора» last. */
export function groupAuthors(books: readonly UiBook[]): UiAuthor[] {
	const groups = new Map<string, UiAuthor>();
	const none: UiBook[] = [];
	for (const b of books) {
		const names = authorNames(b.authors);
		if (!names.length) {
			none.push(b);
			continue;
		}
		for (const n of names) {
			const key = authorKey(n);
			let g = groups.get(key);
			if (!g) groups.set(key, (g = { name: n, books: [] }));
			if (!g.books.includes(b)) g.books.push(b);
		}
	}
	const byTitle = (a: UiBook, b: UiBook) => a.title.localeCompare(b.title, "ru");
	const out = [...groups.values()].sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name), "ru"));
	for (const g of out) g.books.sort(byTitle);
	if (none.length) out.push({ name: NO_AUTHOR, books: none.sort(byTitle), none: true });
	return out;
}

/** What a search finds in an author: the name and the books' titles. */
export function authorMatches(a: UiAuthor, words: readonly string[]): boolean {
	const hay = [fold(a.name), ...a.books.map((b) => b.search)].join(" ");
	return words.every((w) => hay.includes(w));
}
