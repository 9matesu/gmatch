# Architecture diagram book

`architecture.pdf` — 14 landscape pages describing the gmatch topology,
runtime boundaries, data ownership, connection flow, presence, transport,
media ladder, publication, feed projection, arena state machine, DMs,
notifications, worlds and a final architecture reflection.

## Regenerate (offline, no Mermaid/CDN)

```
node docs/diagrams/build.mjs      # -> architecture.html
node docs/diagrams/print.mjs      # -> architecture.pdf (Playwright Chromium)
pdftoppm -png -r 70 architecture.pdf pages/final
```

`build.mjs` renders pure SVG from `kit.mjs` (primitives) + `pages.mjs` (content).
Keeping the diagrams as code means the PDF is reproducible and diffable.

## Review process

Every page was rasterized and inspected (`pages/final-contact.png` is the
contact sheet). The print review caught and fixed two real defects:

1. `box()` left a large empty band under short text — content is now centred.
2. `pill()` rendered `\n` literally in the central node label — it now splits
   on newlines and switches to a rounded-rectangle for multi-line labels.

Page height was reduced from 1040 to 960 so the content fills the sheet without
colliding with the legend.
