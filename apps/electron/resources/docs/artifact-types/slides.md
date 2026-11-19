# Slides artifacts (`slides`)

A `slides` artifact is a deck: a briefing, a review, a pitch, a lesson. It opens with a filmstrip, a presenter view with speaker notes, and exports to PowerPoint and PDF. A deck that will be emailed or presented is still a `slides` artifact; it becomes a .pptx when the person exports it. A PowerPoint file asked for by name ("as PowerPoint", "a .pptx") is that file instead, made with `pptx-tool` at an absolute path: the app shows it under your answer and previews it. Offer Save as artifact afterwards in one line at most.

When nothing says what the deck is about ("make me a deck"), ask the person what it is about and make nothing until they answer.

## Content format

Deck JSON, the same shape as the app's `slides` block (full field reference in `~/.nexgile/docs/slides-and-designs.md`):

```json
{
  "title": "Q3 Business Review",
  "theme": "light",
  "aspectRatio": "16:9",
  "slides": [
    { "layout": "title", "title": "Q3 Business Review", "subtitle": "Revenue, growth and next steps", "notes": "…" }
  ]
}
```

Layouts: `title`, `section`, `bullets`, `two-column`, `image`, `chart`, `quote`, `stats`, `blank`. Every slide may have `notes`.

## Rules

- **One idea per slide**: a title that states the idea as a sentence ("Revenue grew 24%", not "Revenue"), then only what supports it: at most 6 bullets of about 10 words, or one chart, or one table of up to 6 rows, or one diagram.
- **The detail goes in `notes`**, written as what the presenter will say.
- **Design system first**: the project's colours and fonts when it has them; otherwise a theme chosen for the subject, never the generic slate-and-indigo look.
- **Text never below 18 px** on a 1280 × 720 slide, and contrast at least 4.5:1 for every text, accents included.
- **Charts from the data**, with values shown and the source in the slide's notes.
- **Section slides** break a deck of more than 8 slides into parts.
- **No verification loop**: do not re-read or re-render the deck to check it; fix what the app's one look reports in one update.

## Examples

### 1. A quarterly review (10 slides)

Title → "Revenue grew 24% on two enterprise deals" (stats) → section "Customers" → "Churn fell to 1.8%" (chart) → "Three accounts drove expansion" (two-column) → section "Next quarter" → "We hire two support engineers" (bullets) → quote from the largest customer → "Asks" (bullets) → close.

### 2. A lesson deck

"Teach photosynthesis to 12-year-olds in 6 slides": a title, "Plants make food from light" with one image, the equation as a stats slide (light + water + CO₂ → sugar + O₂), a two-column "In the leaf / In the roots", a quiz slide with notes holding the answers, and a recap.

### 3. A decision pitch

"Pitch moving CI to self-hosted runners": "We can halve build time for $900 a month" (stats), "Where the minutes go today" (chart of minutes by job), "Two options" (two-column with cost and risk), "Recommendation and plan" (bullets with dates).
