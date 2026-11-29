// Types for the parts of overlayer.js the reader uses (highlights). Upstream ships plain JavaScript.

export type Draw = (rects: DOMRectList, options?: Record<string, unknown>) => SVGElement;

export class Overlayer {
	readonly element: SVGSVGElement;
	static highlight: Draw;
	static underline: Draw;
	static outline: Draw;
}
