# Clicker layout — spec final (2026-11-29)

**Goal:** the image is the focus. It takes every available pixel, with no frame
and no crop. Everything else is compact in a 300px sidebar.

**Scope note:** this branch also carries earlier product waves (random card drops
and the one-shot QTE, the unified keepsake viewer, live picture-cache updates,
arena card previews, and the tuned combat numbers). The final layout wave was
markup/CSS only; the earlier waves are separate, reviewed changes documented in
SPEC §1 and §7. Do not claim the whole branch is layout-only.

## Shell (exact)

```css
.clicker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  height: calc(100dvh - var(--header-h, 36px) - var(--dock-h, 0px));
  overflow: hidden;
}
.clicker.sidebar-collapsed { grid-template-columns: minmax(0, 1fr) 0px; }
.stage {
  display: grid;
  grid-template-rows: minmax(0, 1fr) 24px;
  min-width: 0;
  min-height: 0;
}
.stage-media { position: relative; min-height: 0; }
.stage-media > :is(img, video) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.sidebar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  min-height: 0;
  overflow: hidden;
  border-left: 1px solid var(--border);
}
.sidebar .feed { flex: 1; min-height: 0; overflow-y: auto; }
```

Lives in `apps/desktop/src/ui/clicker.css`; legacy clicker layout rules were
deleted, not overridden. `--header-h: 36px`. Pinned dock reserves its height in
`--dock-h`; loose dock sets `--dock-h: 0` and appears on hover through the
existing `island-recessed` rule. No document scroll.

## Markup order

```
┌───────────────────────────────────────┬──────────────┐
│ header 36px                                          │
├───────────────────────────────────────┬──────────────┤
│                                       │ stats        │
│ ‹            IMAGEM (contain)       › │ nav (4 col)  │
│          100% da altura livre         │ toolbar (7)  │
│                                       │ skills (2)   │
├───────────────────────────────────────┤ feed/tags ↕  │
│ HP 24px                               │ minted       │
└───────────────────────────────────────┴──────────────┘
```

1. `.stage` holds ONLY the media and the 24px HP row. Side bands use the same
   stage background. Prev/next overlay the edges, visible on hover/focus only.
   Tags and rarity are in the sidebar, never over the picture. No bottom control
   bar.
2. `.sidebar` sections, in order:
   1. Stats: pts, shards, multiplier, dry, KOs in a 3-column tabular grid.
   2. Navigation: `repeat(4, minmax(0,1fr))`, icon above label.
   3. Toolbar: `repeat(7, 32px)`, one line, tooltips.
   4. Skills: 2 columns, name + cost + shortcut; one instance only.
   5. `.feed`: the ONLY scroll area — current item tags/rarity, Real/Hentai
      selector, active tags, `TagsTab`, and the minted card rack.
   6. Fixed footer: `Minted cards N` + `Accept all` on one line.
3. Collapse toggle sets the sidebar column to `0`; media expands.

## Rules

- 4px spacing grid, 32px controls, one radius, 1px dividers (no card in card).
- Reuse theme tokens; no glass/backdrop, gradients, glow, emoji or micro-copy.
- One icon set (phosphor), aria-label/title on icon-only controls.
- Skills, tags and navigation each appear exactly once, including with the
  Actions rail open (`IdleRail` no longer embeds `ShopPanel`).
- Browser Back/Forward and Escape work everywhere; no focus trap outside a
  real modal. No broken images: vault → IDB → gmcache → booru fetch + persist →
  delete the row if nothing yields bytes.

## Rev 4 addendum (user overrides, 2026-11-29)

- The whole tab FLOATS with a 12px margin on all sides; shell height subtracts
  the 24px vertical margin. No document scroll.
- The HP is a colored 2px hairline INSIDE the photo (bottom edge), not a 24px
  row. The media uses the full stage height (604px pinned / 680px loose).
- Sidebar is simplified: stats → 4-col nav → 6-icon toolbar → ONE Tags panel
  (Real/Hentai selector → active tags → market → custom). No card rack in the
  sidebar; skills/caps live in the Tags panel's compact area. No glass, no
  transparency, no duplicated info.
- Minted cards appear ONLY as a one-shot QTE popup: 5 seconds, Accept / Edit /
  Decline, does NOT block clicking the image, expiry discards the card with an
  honest toast. Hidden odds are forbidden; `Drop 20%` is printed.
- The ban tag picker is portaled to `document.body` on `--z-ban` (above gallery,
  browser, viewer and all other overlays).
- 1×1 scoring is on `pointerdown` via a press layer above the art; a real click
  was verified to increment points (0 → 1) in Chromium.

### Rev 4 correction (final UI wave, same day)

Two earlier rev-4 lines above are superseded by the shipped markup:

- The mint is a **centered modal**, not a non-blocking popup. `CardQte` owns the
  screen for its 5s window and blocks stage input; Accept / Edit / Decline and
  the disclosed `Drop 20%` rate are unchanged. Escape and the scrim close it.
- The sidebar no longer owns a stats row or a skills/caps section. Points,
  shards, heat combo and the two one-tap cap buys live in **one slim HUD on the
  stage picture** (`clicker-hud`, `cap-row`); only the cap buttons take input.
  The sidebar is nav → toolbar → feed/tags → footer counters.

A drained foe now also HOLDS its picture until the replacement decodes: the
store parks the visual swap in `pendingNext` and the stage commits atomically
once its byte lookup + `Image.decode()` settle (8s ceiling; a failed decode
advances instead of stranding the player). Grid squares follow the same rule
per cell.

## Acceptance (1440×740, measured in a real browser)

- Media >=600px with pinned dock and >=670px with loose dock.
- Vertical, horizontal and square images all appear whole (`contain`).
- No horizontal scroll, no clipped buttons, no skeleton left after data.
- Shortcuts 1/2 and image click still work (logic untouched).
