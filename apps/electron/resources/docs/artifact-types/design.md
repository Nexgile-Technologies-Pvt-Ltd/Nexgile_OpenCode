# Design artifacts (`design`)

A `design` artifact is a visual design on a pan and zoom canvas: screens of an app, a landing-page mock-up, a poster, a social image, a banner. Its frames export to PNG and SVG, and all frames to a .pptx.

## Content format

Design JSON, the same shape as the app's `design` block (full reference in `~/.nexgile/docs/slides-and-designs.md`): a `title` and `frames`, each frame with a `name`, a `preset` (`mobile` 390 × 844, `desktop` 1440 × 900, `social-square` 1080 × 1080 …) or `width` and `height`, and positioned `elements` (`text`, `shape`, `image`, `chart`, `table`) in px from the frame's top-left corner.

## Rules

- **The project's design system first**: its colours, type and radii when it has them. Otherwise name the palette you chose from the subject in one line of your reply.
- **Avoid the AI look** listed in the artifacts guide (no purple-to-blue gradient hero, no slate with one indigo accent everywhere, no emoji as section markers, no everything-centred layout).
- **One grid per frame**: an 8 px spacing grid, consistent margins (24 px on mobile, 64 to 96 px on desktop), elements aligned to columns.
- **Type from a scale**: one display face and one text face, sizes from the scale, at least 14 px for text on a mobile frame.
- **Real content**: real labels, real numbers, plausible names; never lorem ipsum.
- **Contrast at least 4.5:1** for text on its fill, 3:1 for icons and large text.
- **Several screens are several frames** of one design, named by what the screen does ("Checkout, card entry").

## Examples

### 1. A phone app screen

"Settings page for a bakery ordering app" → one `mobile` frame: header with the shop name, grouped rows (Pickup location, Default order time, Allergens, Notifications) with their current values, a warm palette taken from the bakery's world (flour, crust, oven brick) named in one line of the reply.

### 2. A launch social set

Three frames (`social-square`, `social-story`, `social-landscape`) of the same announcement: the product name, one line of what changed, the date, and one product picture, laid out for each size rather than scaled.

### 3. A landing page mock-up

One `desktop` frame and one `mobile` frame: the hero states the product's job in one sentence with one call to action, then three proof points with real figures, a pricing table and a footer, the mobile frame stacking the same sections in one column.
