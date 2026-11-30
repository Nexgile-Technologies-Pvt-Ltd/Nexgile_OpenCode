# Slides artifacts (`slides`)

A `slides` artifact is a deck: a briefing, a review, a pitch, a lesson. It opens with a filmstrip, a presenter view with speaker notes, and exports to PowerPoint and PDF. A deck that will be emailed or presented is still a `slides` artifact; it becomes a .pptx when the person exports it. A PowerPoint file asked for by name ("as PowerPoint", "a .pptx") is that file instead, made with `pptx-tool` at an absolute path: the app shows it under your answer and previews it. Offer Save as artifact afterwards in one line at most.

When nothing says what the deck is about ("make me a deck"), ask the person what it is about and make nothing until they answer.

## Content format

Deck JSON, the same shape as the app's `slides` block (full field reference in `~/.nexgile-opencode/docs/slides-and-designs.md`):

```json
{
  "title": "Q3 Business Review",
  "theme": "executive",
  "aspectRatio": "16:9",
  "footer": "Northwind · Q3 2026",
  "slides": [
    { "layout": "title", "kicker": "Quarterly review", "title": "Q3 Business Review", "subtitle": "Revenue, growth and next steps", "meta": "Finance team · 14 October 2026", "notes": "…" },
    { "kicker": "Results", "title": "Revenue grew 24% on two enterprise deals", "stats": [{ "value": "$4.2M", "label": "Revenue", "note": "+24% on Q2" }, { "value": "1.8%", "label": "Monthly churn", "note": "Lowest this year" }] }
  ]
}
```

Layouts: `title`, `section`, `bullets`, `two-column`, `image`, `chart`, `quote`, `stats`, `big-number`, `agenda`, `cards`, `timeline`, `comparison`, `table`, `closing`, `blank` (fields in `~/.nexgile-opencode/docs/slides-and-designs.md`). Every slide may have `notes` and a `kicker` (a short line above its title). A title slide takes a `composition`: `editorial` (default), `split` (a colour or `image` panel), `full-bleed` or `center`. Bullets can be numbered cards (`"style": "cards"`).

**Themes are the design styles**: `studio`, `editorial`, `executive`, `midnight`, `aurora`, `bold`, `paper`, `terminal`, `botanical`, `sunset`, `nordic`, `mono`, and each with `-dark`. Each brings its own fonts (drawn exactly in the app, the PDF and the images), card style, title gradient and decoration (grid, rules, bands, glow, mesh or dots). Pick the one that suits the subject and the audience, not the same one every time.

## Rules

- **One idea per slide**: a title that states the idea as a sentence ("Revenue grew 24%", not "Revenue"), then only what supports it: at most 6 bullets of about 10 words, or one chart, or one table of up to 6 rows, or one diagram.
- **The detail goes in `notes`**, written as what the presenter will say.
- **Design system first**: the project's colours and fonts when it has them; otherwise a design-style theme chosen for the subject, never `light` with nothing else.
- **Vary the layouts**: a deck of only `bullets` reads as a wall. Use `big-number` for the one figure that matters, `cards` for three reasons or features, `timeline` for a plan, `comparison` for options, `agenda` after the title in a deck of more than 8 slides, `closing` to end.
- **Text never below 18 px** on a 1280 × 720 slide, and contrast at least 4.5:1 for every text, accents included.
- **Charts from the data**, with values shown and the source in the slide's notes.
- **Section slides** break a deck of more than 8 slides into parts.
- **No verification loop**: do not re-read or re-render the deck to check it; fix what the app's one look reports in one update.

## Examples

### 1. A quarterly review (10 slides)

Theme `executive`. Title → agenda → "Revenue grew 24% on two enterprise deals" (stats) → section "Customers" → "Churn fell to 1.8%" (chart) → "Three accounts drove expansion" (cards) → section "Next quarter" → "The road to general availability" (timeline) → quote from the largest customer → "Asks" (bullets) → closing.

### 2. A lesson deck

"Teach photosynthesis to 12-year-olds in 6 slides": a title, "Plants make food from light" with one image, the equation as a stats slide (light + water + CO₂ → sugar + O₂), a two-column "In the leaf / In the roots", a quiz slide with notes holding the answers, and a recap.

### 3. A decision pitch

"Pitch moving CI to self-hosted runners", theme `terminal-dark`: "We can halve build time for $900 a month" (big-number), "Where the minutes go today" (chart of minutes by job), "Two options" (comparison with cost and risk, the recommended one marked), "Recommendation and plan" (bullets with dates).
