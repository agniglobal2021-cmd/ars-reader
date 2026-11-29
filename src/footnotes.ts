// Footnotes in a window over the page, as in Apple Books: a tap on «¹» shows the note instead of
// carrying you away from the page. Notes are found the way books mark them: EPUB 3 (epub:type,
// role), FB2 (its notes body), and the usual «<sup><a href="notes.html#n12">12</a></sup>» of
// converted books. The note's text is copied into the plugin's own page through a short list of
// harmless tags: nothing of the book's markup comes along.

const EPUB_NS = "http://www.idpf.org/2007/ops";

export interface Footnote {
	/** Where the note is in the book: «Перейти» goes there. */
	href: string;
	/** The mark in the text: «12», «*». */
	label: string;
	body: DocumentFragment;
	text: string;
}

/** A note longer than this is no footnote but a part of the book: the link goes there as usual. */
export const NOTE_MAX = 4000;

function types(el: Element): string {
	return [el.getAttributeNS(EPUB_NS, "type"), el.getAttribute("epub:type"), el.getAttribute("role")]
		.filter(Boolean).join(" ").toLowerCase();
}

const isNoteType = (t: string) => /\b(?:footnote|endnote|rearnote|note)\b|doc-(?:footnote|endnote)/.test(t);
const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
/** «12», «[3]», «(4)», «*», «†», «a» in a superscript. */
const MARK_RE = /^[[(]?(?:\d{1,4}|[*†‡§¶#]{1,3}|\p{L})[\])]?$/u;

/** The link in the text is a footnote mark. */
export function isNoteRef(a: Element): boolean {
	if (/\bnoteref\b|doc-noteref/.test(types(a))) return true;
	const href = a.getAttribute("href") ?? "";
	if (!href.includes("#") || /^\w+:/.test(href)) return false;
	const text = clean(a.textContent).replace(/\s/g, "");
	if (!MARK_RE.test(text)) return false;
	const win = a.ownerDocument.defaultView;
	const sup = !!a.closest("sup") || !!a.querySelector("sup")
		|| (!!win && /super|top/.test(win.getComputedStyle(a).verticalAlign));
	// A bare letter is a mark only as a superscript; a number or a sign, as a link of its own
	return sup || !/^\p{L}$/u.test(text);
}

/** The element that holds the note: the aside or list item it is, or the paragraph of a bare anchor. */
export function noteBox(target: Element): Element | null {
	for (let el: Element | null = target; el; el = el.parentElement) {
		if (isNoteType(types(el))) return el;
		if (/^(BODY|HTML)$/i.test(el.tagName)) break;
	}
	if (/^(?:aside|li|dd|section|div|p|blockquote|footer)$/i.test(target.localName)) return target;
	return target.closest("p, li, dd, div, aside, section, blockquote");
}

const KEEP = new Set(["p", "br", "i", "em", "b", "strong", "sup", "sub", "small", "span", "ul", "ol", "li", "blockquote", "cite", "q", "code", "dl", "dt", "dd", "s", "u"]);
const AS_P = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "header", "div", "section", "aside", "footer", "title", "td", "tr"]);
const SKIP = new Set(["script", "style", "img", "svg", "video", "audio", "iframe", "object", "embed", "form", "input", "button", "math", "table"]);
/** «↩», «^», «Назад»: the way back to the text, not part of the note. */
const BACK_RE = /^(?:[↩↑⤴^←]+|назад|back|return)$/i;

/** The note's text as the plugin's own markup: emphasis kept, links as plain text, nothing else. */
function copyInto(from: Node, to: Node, doc: Document): void {
	for (const node of Array.from(from.childNodes)) {
		if (node.nodeType === 3) {
			to.appendChild(doc.createTextNode(node.textContent ?? ""));
			continue;
		}
		if (node.nodeType !== 1) continue;
		const el = node as Element;
		const name = el.localName.toLowerCase();
		if (SKIP.has(name)) continue;
		if (name === "a") {
			if (BACK_RE.test(clean(el.textContent))) continue;
			copyInto(el, to, doc);
			continue;
		}
		const tag = KEEP.has(name) ? name : AS_P.has(name) ? "p" : null;
		if (!tag) {
			copyInto(el, to, doc);
			continue;
		}
		const out = doc.createElement(tag);
		copyInto(el, out, doc);
		to.appendChild(out);
	}
}

/**
 * The note at `target` (the element its link points to), copied for the window. Null when there is
 * nothing to show or it is too long to be a note.
 */
export function noteContent(target: Element, label: string, doc: Document = document): { body: DocumentFragment; text: string } | null {
	const box = noteBox(target);
	if (!box) return null;
	const text = clean(box.textContent);
	if (!text || text.length > NOTE_MAX) return null;
	const body = doc.createDocumentFragment();
	const name = box.localName.toLowerCase();
	if (name === "p") copyInto(wrap(box), body, doc);
	else if (name === "li" || name === "dd") {
		const p = doc.createElement("p");
		copyInto(box, p, doc);
		body.appendChild(p);
	} else copyInto(box, body, doc);
	dropMark(body, label);
	const shown = clean(body.textContent);
	return shown ? { body, text: shown } : null;
}

/** A paragraph keeps its own element: its text is copied as one paragraph. */
function wrap(el: Element): Node {
	const frag = el.ownerDocument.createDocumentFragment();
	frag.appendChild(el.cloneNode(true));
	return frag;
}

/** The note's own number at its start («1» as the title of an FB2 note, «12.» before the text): shown in the head instead. */
function dropMark(body: DocumentFragment, label: string): void {
	const mark = label.replace(/[[\]()]/g, "");
	if (!mark) return;
	const first = firstText(body);
	if (!first) return;
	const t = first.textContent ?? "";
	const m = new RegExp(`^\\s*[\\[(]?${mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\])]?[.:)]?\\s*`, "u").exec(t);
	if (!m) return;
	first.textContent = t.slice(m[0].length);
	// An element left empty (the FB2 title «1») goes, with the ones around it that held only it
	let node: Node = first;
	while (node.parentNode && node.parentNode !== body && !clean(node.parentNode.textContent)) node = node.parentNode;
	if (!clean(node.textContent)) node.parentNode?.removeChild(node);
}

function firstText(root: Node): Text | null {
	for (const node of Array.from(root.childNodes)) {
		if (node.nodeType === 3 && clean(node.textContent)) return node as Text;
		if (node.nodeType === 1) {
			const t = firstText(node);
			if (t) return t;
		}
	}
	return null;
}

/** The mark of the link: «12» of «[12]». */
export function noteLabel(a: Element): string {
	return clean(a.textContent).replace(/^[[(]|[\])]$/g, "");
}
