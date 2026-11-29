# SVG artifacts (`svg`)

An `svg` artifact is one vector drawing: a logo concept, an icon set, an illustration, a precise diagram or a chart drawn by hand. It is shown on the paper well with Zoom to fit, 100% and Fullscreen, and exports to PNG.

## Content format

One SVG document starting with `<svg xmlns="http://www.w3.org/2000/svg" viewBox="…">`. Give it `role="img"`, an `aria-label`, and a `<title>` as its first child.

The viewer cleans every SVG before it shows it: `<script>`, `on…` attributes, `<foreignObject>`, and any `href` or `xlink:href` that does not point inside the drawing (`#id`) or at a `data:` image are removed. Do not use them; the drawing must stand without them.

## Rules

- **Size by `viewBox` only**: no `width`/`height` in px on the root, so the viewer can fit and zoom it.
- **Colours from the theme or chosen on purpose.** A diagram uses `currentColor` and a few CSS custom properties in an internal `<style>` with a `@media (prefers-color-scheme: dark)` block, so it reads in both themes. A logo or illustration may fix its own colours, then it sets a background shape so it reads on any ground.
- **Text 11 to 13 px for labels** in a diagram; real text, not outlined paths, so it stays selectable and accessible.
- **Shapes on a grid**, every shape with an explicit `fill` (use `fill="none"` for outlines), strokes with round joins where lines meet.
- **Hand-written paths stay short.** A generated or decorative pattern belongs in an `html` page with a canvas, not as thousands of path points.
- **Several concepts are several frames** inside one drawing, side by side with labels, or several artifacts.

## Examples

### 1. A logo concept

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 160" role="img" aria-label="Tidewater logo concept: a wave inside a rounded square, with the word mark">
  <title>Tidewater logo concept</title>
  <rect width="480" height="160" rx="24" fill="#0b3b4a"/>
  <rect x="24" y="24" width="112" height="112" rx="28" fill="#e9f4f2"/>
  <path d="M40 92c16-18 32-18 48 0s32 18 48 0" fill="none" stroke="#0b3b4a" stroke-width="10" stroke-linecap="round"/>
  <text x="164" y="98" font-family="Georgia, serif" font-size="44" fill="#e9f4f2">Tidewater</text>
</svg>
```

### 2. A theme-aware architecture sketch

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 140" role="img" aria-label="The browser calls the API, which reads the cache before the database">
  <title>Read path</title>
  <style>
    :root { --ink: #1d2a33; --accent: #b4441c; }
    @media (prefers-color-scheme: dark) { :root { --ink: #dfe7ec; --accent: #f08a5d; } }
    text { font: 13px system-ui, sans-serif; fill: var(--ink); }
    .box { fill: none; stroke: var(--ink); stroke-width: 1.5; }
    .hot { stroke: var(--accent); }
  </style>
  <rect class="box" x="10" y="40" width="120" height="56" rx="8"/><text x="70" y="73" text-anchor="middle">Browser</text>
  <rect class="box" x="200" y="40" width="120" height="56" rx="8"/><text x="260" y="73" text-anchor="middle">API</text>
  <rect class="box hot" x="390" y="40" width="120" height="56" rx="8"/><text x="450" y="73" text-anchor="middle">Cache</text>
  <path class="box" d="M130 68h70M320 68h70"/>
</svg>
```

### 3. An icon set

Four 24 × 24 icons on a 4 px grid (inbox, archive, snooze, done), drawn as one `viewBox="0 0 120 32"` row with a label under each, strokes of 2 in `currentColor`.
