# Slides and Designs Guide

This guide covers the `slides` and `design` blocks: slide decks and design canvases the agent writes as JSON and the app draws in the chat.

## Overview

| Block | Best for | What the user can do |
|-------|----------|----------------------|
| **`slides`** | Presentations, briefings, pitch decks, lesson decks | Page through slides, view fullscreen with speaker notes, **Present** full-window, download as PowerPoint (.pptx), PDF (one page a slide), or a slide as PNG or SVG |
| **`design`** | Posters, social images, banners, flyers, cards (a screen, mock-up or wireframe is an html page) | See every frame side by side, open a pan/zoom canvas, download frames as PNG or SVG, or all frames as a PDF (each page its frame's size, for printing) or a .pptx |

Use these instead of HTML when the user asks for slides, a deck, a presentation, a poster, a social image, a banner or a flyer. The PowerPoint download has native, editable text boxes, shapes and tables; charts and images become pictures.

**Which to use.** No file format named ("a 6-slide deck", "a presentation"): make a `slides` artifact with `create_artifact`, not a .pptx. It exports to PowerPoint. Use `pptx-tool` only when the person names PowerPoint or .pptx, for a .pptx they already have, or when `create_artifact` is not offered. Inside an answer, a `slides` block illustrates a deck; Save as artifact keeps it.

## Slides

````
```slides
{
  "title": "Q3 Business Review",
  "theme": "light",
  "aspectRatio": "16:9",
  "footer": "Acme Corp · Confidential",
  "slides": [
    { "layout": "title", "title": "Q3 Business Review", "subtitle": "Revenue, growth and next steps", "notes": "Welcome everyone." },
    { "title": "Highlights", "bullets": ["Revenue up 24% year over year", "Two new enterprise customers", { "text": "Globex and Initech", "level": 2 }] },
    { "layout": "section", "title": "Financials" },
    { "title": "Revenue by quarter", "chart": { "chart": "bar", "labels": ["Q1", "Q2", "Q3"], "series": [{ "name": "2026", "values": [140, 160, 186] }], "showValues": true } },
    { "layout": "stats", "title": "By the numbers", "stats": [{ "value": "$186K", "label": "Q3 revenue" }, { "value": "24%", "label": "Growth" }] },
    { "layout": "quote", "quote": "Our best quarter yet.", "author": "CEO" }
  ]
}
```
````

### Deck fields

| Field | Meaning |
|-------|---------|
| `title` | Deck title (header, file names) |
| `theme` | A design style: `studio`, `editorial`, `executive`, `midnight`, `aurora`, `bold`, `paper`, `terminal`, `botanical`, `sunset`, `nordic`, `mono`, each also dark (`studio-dark`, …): its colours, its two bundled fonts, its corners and shadows (see Themes). Also the plain `light`, `dark`, `ocean`, `forest`, or a custom theme object. Leave it out in a `slides` artifact to use the design system in force (the project's, its code's, or the person's default), else `light` |
| `aspectRatio` | `16:9` (1280×720, default) or `4:3` (1024×768) |
| `footer` | Small text at the bottom left of content slides |
| `slideNumbers` | `false` to hide slide numbers (default `true`) |
| `slides` | The slides, in order (at most 200) |

### Slide layouts

Set `layout`, or leave it out and the app picks one from the fields you give.

| Layout | Fields |
|--------|--------|
| `title` | `title`, `subtitle`, `kicker` (a short line above the title), `meta` (who and when, at the bottom), `composition`: `editorial` (default: left-aligned on the style's gradient, its motif beside the title), `split` (the title on the paper, a colour panel on the right; with `image`, the picture fills the panel), `full-bleed` (the accent edge to edge, the title large in white or the accent's ink; with `image`, the picture under a dark scrim) or `center` (also `align: "center"`) |
| `section` | `title`, `subtitle`, `number` (`"02"`; counted for you, `false` hides it). Accent-coloured divider slide |
| `bullets` | `title`, `bullets` (strings, or `{ "text", "level" }` for nested points) or `body` (a paragraph). `"style": "cards"` (or `"numbered": true`) draws 2 to 6 points as numbered cards, a level-2 point as the detail of the card above it |
| `two-column` | `title`, `leftTitle`, `left`, `rightTitle`, `right` (each side: bullets array or a paragraph), drawn as two cards |
| `image` | `title`, `image` (absolute path or data:image URL), `caption`, optional `bullets` (image moves right), `fit` (`contain`/`cover`) |
| `chart` | `title`, `chart` (see Charts), optional `bullets` beside it; the chart sits on a card |
| `quote` | `quote`, `author`, `role` |
| `stats` | `title`, `stats`: up to 4 `{ "value", "label", "note"?, "color"? }` cards (`note`: "+24% on Q2") |
| `big-number` | `value` (one figure, "24%"), `label` under it, and beside it `kicker`, `title` (what the figure means), `detail` |
| `agenda` | `items`: up to 8 strings or `{ "title", "detail" }`, numbered; `title` defaults to "Agenda" |
| `cards` | `cards`: 2 to 6 `{ "title", "text", "icon"? }` (features, pillars, reasons); `icon` is a 1–3 character mark, else the card's number |
| `timeline` | `steps`: up to 6 `{ "label" (the date), "title", "detail", "state"? }`, `state` `done`, `now` or `next` draws progress |
| `comparison` | `options`: 2 to 4 `{ "title", "subtitle"? (a price, a summary), "points": [...], "recommended"?: true, "badge"? }` |
| `table` | `table`: `{ "columns": [...], "rows": [[...]] }` (up to about 8 rows), lines between rows |
| `closing` | `title` (default "Thank you"), `subtitle`, `meta` (contact). Centred, on the style's gradient; takes `composition` like `title` |
| `blank` | Only `elements` (and an optional `title`) |

Every content slide can have a `kicker`: a short capitalised line above its title naming the part of the deck ("Results", "Customers").

Every slide can also have an `id` (a short name such as `"roadmap"`; a slide without one is `slide-<n>`, counting from 1), which a change to one slide names (`update_artifact` edits with `"slide": "<id>"` match only inside that slide), `notes` (speaker notes, shown in the fullscreen view and exported to PowerPoint), `background` (hex color) and `elements` (positioned elements drawn on top of the layout, see below).

Keep slides light: one idea per slide, at most 6 bullets of about 10 words each. Put the detail in `notes`.

### Deck check

Every version of a `slides` artifact is checked, and the findings come back with the version (it is saved whatever they say; fix them in one update):

- at most 4 font faces in the deck (the theme's and every element's `fontFamily`)
- slide 1 is a `title` (or `section`) slide
- one idea a slide: one heading, at most 6 top-level points
- at most about 40 words of body text a slide (its title, the footer and the slide number apart); move the rest to `notes`
- text contrast of at least 4.5:1 on what is behind it (the slide, a filled shape, its own `fill`)
- no text closer to an edge than 3% of the slide's shorter side (22 px on a 16:9 slide)
- at most 200 elements and 4,000 characters of notes a slide

## Designs

A design is one or more frames (artboards). Coordinates are pixels from the frame's top-left corner.

````
```design
{
  "title": "Launch campaign",
  "theme": "dark",
  "frames": [
    {
      "name": "Instagram post",
      "preset": "social-square",
      "background": "#0F172A",
      "elements": [
        { "type": "shape", "shape": "roundRect", "x": 60, "y": 60, "w": 960, "h": 960, "fill": "#1E293B", "radius": 48 },
        { "type": "text", "x": 120, "y": 160, "w": 840, "h": 260, "text": "Nexgile Code 1.0", "fontSize": 110, "bold": true, "color": "#F8FAFC" },
        { "type": "text", "x": 120, "y": 440, "w": 840, "h": 120, "text": "Your AI coworker, now on every desktop.", "fontSize": 44, "color": "#94A3B8" },
        { "type": "shape", "shape": "roundRect", "x": 120, "y": 820, "w": 360, "h": 100, "fill": "#818CF8", "radius": 50, "text": "Download now", "textColor": "#0F172A", "fontSize": 36, "bold": true }
      ]
    },
    { "name": "Story", "preset": "social-story", "elements": [] }
  ]
}
```
````

A single frame can also be written flat: `{ "title", "width", "height", "background", "elements": [...] }`.

Frame `preset` sizes: `desktop` 1440×900, `laptop` 1280×800, `tablet` 834×1194, `mobile` 390×844, `social-square` 1080×1080, `social-story` 1080×1920, `social-landscape` 1200×630, `a4-portrait` 794×1123, `a4-landscape` 1123×794, `letter` 816×1056, `slide` 1280×720. Or give `width` and `height`.

## Elements

All elements take `x`, `y`, `w`, `h` (pixels), and optionally `rotate` (degrees) and `opacity` (0–1). Colors are hex (`#RRGGBB`, `#RGB`, `#RRGGBBAA`) or `transparent`; anything else falls back to the theme.

| Type | Fields |
|------|--------|
| `text` | `text` (use `\n` for line breaks) or `bullets`; `fontSize` (px), `color`, `bold`, `weight` (100–900), `italic`, `caps`, `tracking` (letter-spacing in em), `bulletColor`, `align` (`left`/`center`/`right`), `valign` (`top`/`middle`/`bottom`), `lineHeight`, `fill`, `radius`, `padding`, `fontFamily` (a font stack of its own; the theme's otherwise) |
| `shape` | `shape`: `rect`, `roundRect`, `ellipse`, `line`, `arrow`; `fill`, `gradient` (`{ "from", "to", "angle" }`, angle clockwise from left-to-right), `shadow` (`soft` or `lifted`), `stroke`, `strokeWidth`, `radius`, and `text`, `textColor`, `fontSize`, `bold`, `fontFamily` for a label. Lines and arrows run from (`x`, `y`) to (`x + w`, `y + h`). |
| `image` | `src` (absolute local path or `data:image/...;base64,` URL), `fit` (`cover`/`contain`), `radius`, `alt`. Remote URLs are not loaded: download the image first. |
| `chart` | See Charts |
| `table` | `columns` (header strings), `rows` (arrays of cells), `fontSize`, `headerFill`, `headerColor`, `color`, `borderColor`, `lines` (`grid` or `rows`), `stripe` (fill of every other row) |

## Charts

```json
{ "chart": "line", "title": "Weekly active users", "labels": ["W1", "W2", "W3"], "series": [{ "name": "2026", "values": [12, 15, 21] }], "showValues": false }
```

- `chart`: `bar`, `line`, `area`, `scatter` (`x`: the x value of each point), `stacked-bar`, `pie`, `donut`. Charts here, on dashboards (`data` artifacts) and in ```chart blocks are drawn by one renderer, so they look the same
- `xLabel`, `yLabel`: axis titles with their unit (`"Signups (thousands)"`); `unit` is added to values
- `series`: `[{ "name", "values", "color"? }]`, or `values` for a single series
- Pie and donut charts use the first series; `labels` name the slices
- `showLegend` (default on for several series and for pies), `showValues`, `fontSize`

In a slide use `"chart": { ... }` (there `"type": "line"` also names the kind); on a canvas use `{ "type": "chart", "x", "y", "w", "h", ... }`.

## Themes

The design styles are the themes to reach for: the same twelve looks pages use (`kit:styles/<style>.css`), so a deck and a page about one subject can match. Each sets the colours, a display face for titles and big figures and a text face from the bundled kit (drawn in the app, the PDF and the images exactly; the PowerPoint download names them, and a computer without them falls back), card corners and shadows, and the title slide's gradient. Pick by the subject: `studio` (product, SaaS), `editorial` (a story, an explainer), `executive` (a board, finance), `midnight` (a launch, dark), `aurora` (a product keynote), `bold` (a pitch), `paper` (research), `terminal` (engineering, dark), `botanical` (wellbeing, food, nature), `sunset` (an event), `nordic` (a calm plan), `mono` (minimal). Add `-dark` for the dark version.

A custom theme starts from a built-in one and overrides colors:

```json
"theme": { "base": "studio", "accent": "#E11D48", "background": "#FFF1F2", "foreground": "#1F2937", "muted": "#6B7280", "surface": "#FFE4E6", "onAccent": "#FFFFFF", "palette": ["#E11D48", "#0EA5E9", "#22C55E"] }
```

It can also set `fontFamily` (the text face; titles use it too unless `displayFont` is given), `displayFont`, `displayWeight`, `accent2`, `card`, `rule`, `heroFrom`, `heroTo`, `radius` and `shadow`. Outside the kit, use widely installed fonts (Arial, Helvetica, Georgia, Verdana) so the PowerPoint download looks the same on other computers.

## Large decks

For long decks, write the spec to a JSON file and reference it:

````
```slides
{ "src": "/absolute/path/to/deck.json", "title": "Training deck" }
```
````

## Errors

If the spec has a problem, the block shows the reason with its JSON path (for example `slides[3].elements[0]: unknown element type "circle"`). Fix the spec and send the block again.
