// Types for the parts of epubcfi.js the reader uses (bookmarks). Upstream ships plain JavaScript.

export const isCFI: RegExp;
/** A range CFI collapsed to its start (or, with `toEnd`, its end); a point stays as it is. */
export function collapse(cfi: string, toEnd?: boolean): string;
/** −1, 0 or 1: which of two places comes first in the book. */
export function compare(a: string, b: string): number;
