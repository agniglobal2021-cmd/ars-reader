// Author cards: a note per author in «Авторы» — the portrait on top, other spellings of the name in
// «aliases», whatever you write about the author below. The book cards' «Автор» links to them, so
// the author's card lists their books in its backlinks, without the plugin too.

import type { App, FrontMatterCache, TFile } from "obsidian";
import type { AuthorChoice } from "./author-hints";
import { authorKey, authorName, authorNames, isAuthorLink } from "./authors";
import { splitFrontmatter, withCover } from "./card-body";
import { prepareCover } from "./cover";
import { inFolder, safeName } from "./names";
import { list, P, type Fm } from "./props";
import { ensureFolder, freePath } from "./vault";

export const PORTRAIT = "Портрет";

export interface AuthorCard {
	file: TFile;
	/** The note's name: how the library writes the author. */
	name: string;
	/** Other spellings: «aliases» of the note. */
	aliases: string[];
	portrait: TFile | null;
}

export interface AuthorDeps {
	/** «Авторы». */
	folder(): string;
	/** Where portraits go: the covers' folder. */
	pictures(): string;
}

export class AuthorCards {
	constructor(private readonly app: App, private readonly deps: AuthorDeps) {}

	private fm(file: TFile): FrontMatterCache | undefined {
		return this.app.metadataCache.getFileCache(file)?.frontmatter;
	}

	isAuthorCard(file: TFile): boolean {
		return file.extension === "md" && inFolder(file.path, this.deps.folder());
	}

	/** Every author card, as the note index has them. */
	all(): AuthorCard[] {
		const out: AuthorCard[] = [];
		for (const file of this.app.vault.getMarkdownFiles()) {
			if (!this.isAuthorCard(file)) continue;
			const fm = this.fm(file);
			const raw = fm?.[PORTRAIT];
			const link = typeof raw === "string" ? /\[\[([^\]|#]+)/.exec(raw)?.[1] ?? raw : "";
			const pic = link ? this.app.metadataCache.getFirstLinkpathDest(link.trim(), file.path) : null;
			out.push({ file, name: file.basename, aliases: list(fm?.aliases), portrait: pic && pic.extension !== "md" ? pic : null });
		}
		return out;
	}

	/** The card of this name, written any way: by the note's name or one of its other spellings. */
	find(name: string, cards: readonly AuthorCard[] = this.all()): AuthorCard | null {
		const key = authorKey(authorName(name));
		if (!key) return null;
		return cards.find((c) => authorKey(c.name) === key) ?? cards.find((c) => c.aliases.some((a) => authorKey(a) === key)) ?? null;
	}

	/** By the key of every spelling: how the dashboard puts «Толстой Л. Н.» with «Лев Толстой». */
	names(cards: readonly AuthorCard[] = this.all()): Map<string, AuthorCard> {
		const out = new Map<string, AuthorCard>();
		for (const c of cards) for (const n of [...c.aliases, c.name]) out.set(authorKey(n), c);
		return out;
	}

	/**
	 * Every author of the library, for the form: the cards, and the names in book cards that have no
	 * card yet (cards of older versions, before they get theirs).
	 */
	choices(bookCards: readonly TFile[]): AuthorChoice[] {
		const cards = this.all();
		const seen = new Set(this.names(cards).keys());
		const out: AuthorChoice[] = cards.map((c) => ({ name: c.name, aliases: c.aliases }));
		for (const card of bookCards) {
			for (const n of authorNames(list(this.fm(card)?.[P.author]).map(authorName))) {
				const key = authorKey(n);
				if (!key || seen.has(key)) continue;
				seen.add(key);
				out.push({ name: n, aliases: [] });
			}
		}
		return out.sort((a, b) => a.name.localeCompare(b.name, "ru"));
	}

	/** The author's card, made when there is none yet; a card made joins `cards`. */
	async ensure(name: string, cards: AuthorCard[] = this.all()): Promise<TFile> {
		const found = this.find(name, cards);
		if (found) return found.file;
		const folder = this.deps.folder();
		await ensureFolder(this.app, folder);
		const base = safeName(authorName(name), 100);
		const file = await this.app.vault.create(freePath(this.app, folder, base), "\n");
		cards.push({ file, name: file.basename, aliases: [], portrait: null });
		return file;
	}

	link(file: TFile, from: string): string {
		return `[[${this.app.metadataCache.fileToLinktext(file, from, true)}]]`;
	}

	/** Names as links to their cards, the cards made when needed. Each author once. */
	async links(names: readonly string[], from: string): Promise<string[]> {
		const cards = this.all();
		const out: string[] = [];
		for (const n of authorNames(names.map(authorName))) {
			const link = this.link(await this.ensure(n, cards), from);
			if (!out.includes(link)) out.push(link);
		}
		return out;
	}

	/**
	 * The portrait from a picture: a JPEG of at most 800 points in the covers' folder, «Портрет» in
	 * the card and the picture at the top of its text. A portrait already there is replaced in place.
	 */
	async setPortrait(file: TFile, picture: Blob): Promise<TFile> {
		const img = await prepareCover(picture);
		if (!img) throw new Error("это не картинка");
		const folder = this.deps.pictures();
		await ensureFolder(this.app, folder);
		const old = this.all().find((c) => c.file === file)?.portrait ?? null;
		let pic: TFile;
		// A portrait Читальня made is replaced in its place, also after the card was renamed
		if (old && old.extension === img.ext && /\(портрет\)(?: \d+)?$/.test(old.basename)) {
			await this.app.vault.modifyBinary(old, img.data);
			pic = old;
		} else {
			const base = `${file.basename} (портрет)`;
			pic = await this.app.vault.createBinary(freePath(this.app, folder, base, (i) => `${base} ${i}`, img.ext), img.data);
		}
		const linktext = this.app.metadataCache.fileToLinktext(pic, file.path, true);
		await this.app.fileManager.processFrontMatter(file, (fm: Fm) => {
			fm[PORTRAIT] = `[[${linktext}]]`;
		});
		const oldNames = old && old !== pic ? [this.app.metadataCache.fileToLinktext(old, file.path, true), old.name] : [];
		await this.app.vault.process(file, (t) => {
			const [head, body] = splitFrontmatter(t);
			return head + withCover(body, linktext, oldNames);
		});
		return pic;
	}

	/**
	 * Book cards of older versions name their authors in plain text: each name becomes a link to the
	 * author's card, made when needed. Returns how many book cards changed.
	 */
	async linkAll(bookCards: readonly TFile[]): Promise<number> {
		const cards = this.all();
		let changed = 0;
		for (const card of bookCards) {
			const raw = list(this.fm(card)?.[P.author]);
			if (!raw.length) continue;
			const plain = raw.filter((v) => !isAuthorLink(v) || !this.app.metadataCache.getFirstLinkpathDest(authorLinkPath(v), card.path));
			if (!plain.length) continue;
			const links: string[] = [];
			for (const v of raw) {
				const names = plain.includes(v) ? authorNames([authorName(v)]) : [];
				if (!names.length && !links.includes(v)) links.push(v);
				for (const n of names) {
					const link = this.link(await this.ensure(n, cards), card.path);
					if (!links.includes(link)) links.push(link);
				}
			}
			try {
				await this.app.fileManager.processFrontMatter(card, (fm: Fm) => {
					fm[P.author] = links;
				});
				changed++;
			} catch (e) {
				console.error("[ars-reader] author links", card.path, e);
			}
		}
		return changed;
	}
}

/** The path inside «[[path|alias]]». */
function authorLinkPath(value: string): string {
	return /\[\[([^\]|#]+)/.exec(value)?.[1]?.trim() ?? value;
}

