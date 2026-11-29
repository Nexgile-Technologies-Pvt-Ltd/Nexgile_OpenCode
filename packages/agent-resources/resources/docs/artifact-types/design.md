# Design artifacts (`design`)

A `design` artifact is a fixed-size graphic on a pan and zoom canvas: a poster, a social image or a set of them, a banner, a flyer, a card. Its frames export to PNG and SVG, and all frames to a PDF (a page per frame, each its frame's size, for printing) and a .pptx.

A screen is not a design: an app screen, a settings page, a website or landing-page mock-up, a dashboard or a wireframe is an `html` page on a template (built from the kit's components, in light and dark, at 390 and 1280 px), or an `app` when people will click through it. A design places every element as an absolute box, so a screen made as one is slow to lay out and cuts its text off.

## Content format

Design JSON, the same shape as the app's `design` block (full reference in `~/.nexgile-opencode/docs/slides-and-designs.md`): a `title` and `frames`, each frame with a `name`, a `preset` (`mobile` 390 × 844, `desktop` 1440 × 900, `social-square` 1080 × 1080 …) or `width` and `height`, and positioned `elements` (`text`, `shape`, `image`, `chart`, `table`) in px from the frame's top-left corner.

Give every frame an `id` (letters, digits, `-` and `_`, unique in the design: `post-1`, `checkout`) and name the elements you will change later (`"name": "headline"`). A frame without an `id` is `frame-1`, `frame-2` … by its place. At most 50 frames; HTML is refused.

## Changing a design

Change one frame at a time with `update_artifact` edits addressed by frame id, never by rewriting the whole design. Only the frames an edit names change in the new version.

| Edit | `old` | `new` |
| --- | --- | --- |
| Set one value | `frames.post-2.elements[name=headline].fontSize` | `96` (JSON, or plain text for a string) |
| Replace a frame | `frames.post-2` | the whole frame as JSON |
| Add a frame | `frames.post-4` (a new id) | the frame as JSON |
| Remove a frame | `frames.post-2` | `""` |

Paths are dot segments with `[n]` (an index) or `[name=x]` (the element named x); `null` deletes a key. Every edit of one call is a frame edit, or none is.

## Design checks

The viewer lists what the design rules find in each frame: text outside the safe area, text too small for the frame's size (under 20 px on a frame whose short side is 1000 px or more, 14 px from 600 px, 12 px below), a text box too short for its lines (they are cut off: size `h` for every line, `fontSize × lineHeight` each, plus `padding` twice), text below 4.5:1 contrast, more than three font faces, and images with no `alt`. Fix them before you finish.

## Rules

- **The project's design system first**: its colours, type and radii when it has them. Otherwise name the palette you chose from the subject in one line of your reply.
- **Avoid the AI look** listed in the artifacts guide (no purple-to-blue gradient hero, no slate with one indigo accent everywhere, no emoji as section markers, no everything-centred layout).
- **One grid per frame**: an 8 px spacing grid, consistent margins (24 px on mobile, 64 to 96 px on desktop), elements aligned to columns.
- **Type from a scale**: one display face and one text face, sizes from the scale, at least 14 px for text on a mobile frame.
- **Real content**: real labels, real numbers, plausible names; never lorem ipsum.
- **Contrast at least 4.5:1** for text on its fill, 3:1 for icons and large text.
- **A set is several frames** of one design (each size of one announcement, a series of posts), named by what each one is ("Story, opening day").

## Examples

### 1. A poster

"A poster for our bakery's sourdough class on Saturday 14 March" → one `a4-portrait` frame: the class name as the display headline, the date, time, price and address as a short block, one loaf illustrated in shapes, and a warm palette taken from the bakery's world (flour, crust, oven brick) named in one line of the reply.

### 2. A launch social set

Three frames (`social-square`, `social-story`, `social-landscape`) of the same announcement: the product name, one line of what changed, the date, and one product picture, laid out for each size rather than scaled.

### 3. A web banner

One `social-landscape` frame (1200 × 630) for a link preview: the product's job in one line at display size, one figure that proves it, the logo mark in a corner, and nothing within 48 px of the edges.
