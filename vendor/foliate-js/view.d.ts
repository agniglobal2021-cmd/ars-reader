// Types for the parts of foliate-js the reader uses. Upstream ships plain JavaScript.

export interface TOCItem {
	label: string;
	href: string;
	subitems?: TOCItem[];
	/** Assigned by the view in reading order when the book opens. */
	id?: number;
}

/** A fixed-layout page drawn by the app (PDF): its frame, and what to do when it is shown at a scale. */
export interface PageSource {
	src: string;
	/** Draws the page at `scale`; settles once it can be seen. */
	onZoom?(o: { doc: Document; scale: number }): void | Promise<void>;
}

export interface Section {
	load(): string | PageSource | Promise<string | PageSource>;
	unload?(): void;
	createDocument?(): Document | Promise<Document>;
	size?: number;
	linear?: string;
	cfi?: string;
	id?: unknown;
}

export type LanguageMap = string | Record<string, string>;
export type Contributor = string | { name?: LanguageMap; role?: string | string[] };

export interface BookMetadata {
	title?: LanguageMap;
	subtitle?: LanguageMap;
	author?: Contributor | Contributor[];
	translator?: Contributor | Contributor[];
	editor?: Contributor | Contributor[];
	publisher?: Contributor | Contributor[];
	published?: string;
	language?: string | string[];
	identifier?: string;
	subject?: unknown;
	description?: string;
	[key: string]: unknown;
}

export interface Book {
	sections: Section[];
	dir?: string;
	toc?: TOCItem[];
	metadata?: BookMetadata;
	rendition?: { layout?: string; spread?: string };
	getCover?(): Promise<Blob | null> | Blob | null;
	isExternal?(href: string): boolean;
	transformTarget?: EventTarget;
}

export interface Progress {
	fraction: number;
	section?: { current: number; total: number };
	location?: { current: number; next: number; total: number };
	time?: { section: number; total: number };
	tocItem?: TOCItem;
	pageItem?: TOCItem;
	cfi: string;
	range?: Range;
}

export interface Renderer extends HTMLElement {
	setStyles?(styles: string | [string, string]): void;
	next(): Promise<void>;
	prev(): Promise<void>;
	heads?: HTMLElement[];
	feet?: HTMLElement[];
	readonly atStart?: boolean;
	readonly atEnd?: boolean;
	getContents(): { index: number; doc: Document }[];
	destroy(): void;
}

export class View extends HTMLElement {
	book: Book;
	renderer: Renderer;
	isFixedLayout: boolean;
	lastLocation: Progress | null;
	open(book: Book | File | Blob | string): Promise<void>;
	init(options: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
	close(): void;
	goTo(target: string | number): Promise<unknown>;
	goToFraction(fraction: number): Promise<void>;
	prev(distance?: number): Promise<void>;
	next(distance?: number): Promise<void>;
	goLeft(): Promise<void>;
	goRight(): Promise<void>;
	getSectionFractions(): number[];
	/** Section index (and anchor) of an href, a CFI or a section number. */
	resolveNavigation(target: string | number): { index: number; anchor?: (doc: Document) => Element | Range | null } | undefined;
	/** The CFI of a range in section `index` (of the section itself without a range). */
	getCFI(index: number, range?: Range): string;
	/** Draws an annotation where its CFI is (through «draw-annotation»), or takes it away. */
	addAnnotation(annotation: Annotation, remove?: boolean): Promise<{ index: number; label: string } | undefined>;
	deleteAnnotation(annotation: Annotation): Promise<unknown>;
	deselect(): void;
	/** Finds the query in the book, section by section; marks the matches. */
	search(opts: SearchOptions): AsyncGenerator<SearchStep | "done">;
	clearSearch(): void;
}

export interface Annotation {
	value: string;
	[key: string]: unknown;
}

export interface SearchOptions {
	query: string;
	/** Only this section. */
	index?: number;
	matchCase?: boolean;
	matchDiacritics?: boolean;
	matchWholeWords?: boolean;
	draw?: (rects: DOMRectList, options?: Record<string, unknown>) => SVGElement;
	drawOptions?: Record<string, unknown>;
}

export interface SearchExcerpt {
	pre: string;
	match: string;
	post: string;
}

export interface SearchStep {
	progress?: number;
	label?: string;
	subitems?: { cfi: string; excerpt: SearchExcerpt }[];
}

export class ResponseError extends Error {}
export class NotFoundError extends Error {}
export class UnsupportedTypeError extends Error {}
export function makeBook(file: File | Blob | string): Promise<Book>;
