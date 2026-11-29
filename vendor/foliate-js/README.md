# foliate-js (vendored)

Upstream: https://github.com/johnfactotum/foliate-js, commit in `UPSTREAM`. MIT, see `LICENSE`.

Only the modules the reader uses are copied. Changes against upstream:

- `tags.js` (new): custom element names carry the plugin version (`foliate-view-0-1-0`, …), and
  `define()` skips names that are already registered. An updated plugin then works without
  restarting Obsidian, and turning the plugin off and on again does not throw.
- `view.js`, `paginator.js`, `fixed-layout.js`: use `TAG` and `define()` from `tags.js`.
- `view.js`: PDF is not opened by foliate's `pdf.js`. `src/pdf.ts` makes the book with the PDF.js
  Obsidian already ships, so PDF.js is not bundled; its sections return `{ src, onZoom }`.
- `paginator.js`: `View.render()` returns when its frame is already detached. Closing a pane could
  otherwise let a last resize reach a frame without a document and throw.
- `paginator.js`: the page curl (`turn` attribute: `curl`, `slide`, `none`). A drag pulls the page
  by its corner (`src/curl.ts` draws it); a second view of the section shows the page under the
  turning one, with section loads counted so that both views can share a section. The `turning`
  attribute is set while a page turns.
- `fixed-layout.js`: the same curl for fixed layouts (PDF, comics, fixed-layout EPUB). The pages
  stand in a sheet; a turn draws the target spread in a second sheet under it and swaps the two
  when it is done, so nothing loads twice. The next spread is drawn ahead; a turn waits for a
  PDF page's picture (`onZoom` may return a promise). Without the curl a swipe still turns the
  page. `paper`/`paper-dark` attributes give the colour of the page's back.
- `paginator.js`, `fixed-layout.js`: `drag="off"` — a drag does not turn the page; taps and keys
  still do.
- `paginator.js`: a book closed while a page still turns or new styles still land does not throw:
  the late steps find no view and stop. `fixed-layout.js`: closing stops the preloading timer and
  the glide of a zoomed page.
- `fixed-layout.js`: two-finger zoom, up to 5×. The sheet scales under the fingers and is redrawn
  sharp when they lift, the point between them staying put; the second finger is taken from
  `touches` of the first move, where Chromium may first report it. A zoomed page pans with one
  finger and glides on; pulled past an edge it turns (unless `drag="off"`). The zoom is kept from
  page to page, each new page starting at its top; the `zoomed` attribute is set meanwhile, and
  the curl waits until the page is back to its size.
- `paginator.js`: a long press and a selection belong to iOS: a finger held still before it moves,
  or one moving while words are selected, neither curls the page nor slides it, so the selection
  can be made and its handles moved.
- `fb2.js`: the metadata also carries `publishYear` and `isbn` from `publish-info` (the paper
  edition). The cover is taken only from a picture inside the book (`data:`), never fetched from
  an address the book names.

Types: `view.d.ts`, `tags.d.ts`, `epubcfi.d.ts` and `overlayer.d.ts` are ours, for the parts the reader uses.

Scripts in books are blocked outside this folder, in `src/sanitize.ts`: every section passes
through it before it is shown, whatever the format.

Vendored by foliate-js itself, in `vendor/`:

- zip.js by Gildas Lormeau, BSD-3-Clause license: https://github.com/gildas-lormeau/zip.js
- fflate by Arjun Barrett, MIT license: https://github.com/101arrowz/fflate
