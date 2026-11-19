/**
 * Sample artifacts drawn with the artifact theme only (ART-12, #245): a document, a sheet and slides, each a
 * whole HTML document that links `kit:artifact-theme.css` and the three faces it names, with no colour of
 * its own. They show what a renderer built on the tokens looks like, and the design e2e renders them in
 * light and dark and checks their contrast with axe. A test fails when this file holds a raw colour.
 * Browser-safe.
 */

const HEAD = (title: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<link rel="stylesheet" href="kit:artifact-theme.css">
<link rel="stylesheet" href="kit:fonts/fraunces.css">
<link rel="stylesheet" href="kit:fonts/ibm-plex-sans.css">
<link rel="stylesheet" href="kit:fonts/ibm-plex-mono.css">
<style>
  body { margin: 0; padding: var(--art-space-4) var(--art-space-3); }
  .art-slides { display: grid; gap: var(--art-space-3); max-width: 880px; margin-inline: auto; }
  .art-sheet { max-width: 880px; margin-inline: auto; overflow-x: auto; }
</style>
</head>`

/** A short memo: title, headings, text, a list, a quote, inline code and a code block. */
const DOC = `${HEAD('Bakery opening plan')}
<body class="art-document">
<main class="art-measure">
  <h1>Bakery opening plan</h1>
  <p class="art-caption">Draft for the team, week 47</p>
  <p>We open the second shop on Harbour Street on 2 December. This plan covers the bake schedule, the people on each shift and what we still need to buy.</p>
  <h2>Bake schedule</h2>
  <p>The first bake starts at <code>04:30</code>, so bread is on the shelf when the doors open at seven.</p>
  <ul>
    <li>Sourdough and rye bake first; they need the longest proof.</li>
    <li>Pastries follow at six, from dough laminated the day before.</li>
    <li>A second, smaller bake at eleven covers the lunch rush.</li>
  </ul>
  <h3>Open questions</h3>
  <blockquote>Can the old deck oven hold two full loads at once, or do we stagger them?</blockquote>
  <pre><code>loaves_per_hour = deck_trays * loaves_per_tray * (60 / bake_minutes)</code></pre>
  <p>Questions to <a href="#owner">the owner</a> before Friday.</p>
</main>
</body>
</html>
`

/** A small sheet: a header row, row headers and figures right-aligned. */
const SHEET = `${HEAD('Weekly loaves')}
<body class="art-document">
<div class="art-sheet">
  <h1>Weekly loaves</h1>
  <table class="art-table">
    <caption class="art-caption">Loaves baked per day, week 47</caption>
    <thead>
      <tr><th scope="col">Loaf</th><th scope="col" class="num">Mon</th><th scope="col" class="num">Tue</th><th scope="col" class="num">Wed</th><th scope="col" class="num">Total</th></tr>
    </thead>
    <tbody>
      <tr><th scope="row">Sourdough</th><td class="num">42</td><td class="num">57</td><td class="num">38</td><td class="num">137</td></tr>
      <tr><th scope="row">Rye</th><td class="num">18</td><td class="num">22</td><td class="num">20</td><td class="num">60</td></tr>
      <tr><th scope="row">Baguette</th><td class="num">64</td><td class="num">71</td><td class="num">59</td><td class="num">194</td></tr>
    </tbody>
  </table>
</div>
</body>
</html>
`

/** Two slides: a title slide and a slide with points. */
const SLIDES = `${HEAD('Harbour Street launch')}
<body class="art-document">
<div class="art-slides">
  <section class="art-slide" aria-label="Slide 1">
    <p class="art-slide-kicker">Launch review</p>
    <h1>Harbour Street, two weeks in</h1>
    <p>What sold, what didn't, and what we change next.</p>
  </section>
  <section class="art-slide" aria-label="Slide 2">
    <h2>What we learned</h2>
    <ul>
      <li>Baguettes sell out by noon; bake a third batch.</li>
      <li>Rye moves slowly; halve the morning bake.</li>
      <li>Lunch is a third of the day's takings.</li>
    </ul>
  </section>
</div>
</body>
</html>
`

export type ArtifactDesignSampleKind = 'doc' | 'sheet' | 'slides'

export const ARTIFACT_DESIGN_SAMPLES: Readonly<Record<ArtifactDesignSampleKind, { title: string; html: string }>> = {
  doc: { title: 'Bakery opening plan', html: DOC },
  sheet: { title: 'Weekly loaves', html: SHEET },
  slides: { title: 'Harbour Street launch', html: SLIDES },
}
