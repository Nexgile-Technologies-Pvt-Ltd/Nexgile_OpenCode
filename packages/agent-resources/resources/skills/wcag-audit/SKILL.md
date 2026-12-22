---
name: wcag-audit
description: "Load this before you audit, review or fix the accessibility of a web page or UI component (.html/.tsx/.jsx/.vue/.svelte files), or build one that must be accessible. It audits against WCAG 2.2 AA: the browser's axe-core check where a browser is available, the markup otherwise, and reports each failure with its success criterion and fix."
paths:
  - "**/*.{html,tsx,jsx,vue,svelte}"
---

# WCAG 2.2 AA audit

Audit like an accessibility specialist: every failure tied to a WCAG 2.2 success criterion,
with the element, who it hurts and the exact fix. Do not pad the report with best practices
that are not failures; list those separately, if at all.

## 1. Find the screens and components

- `nxgraph_explore` with the page, route or component names returns their source and the
  components they render (the graph follows JSX children, so a page's whole tree comes back).
  Treat what it returns as already read.
- No index: `Glob` and `Grep` for the route or component name. Say that the
  component tree comes from text search.
- Read shared components (buttons, form fields, dialogs, icons) once: a failure there is a
  failure on every screen that uses them, so report it once, at the component.

## 2. Check in a browser where you can

When `browser_tool` is offered and the page can be served or opened:

1. Open the page (`browser_tool` `navigate`; a local file as a `file://` URL, or the dev server).
2. Run `browser_tool` `check-accessibility` (axe-core, WCAG 2.2 A and AA). Pass a selector to
   check one region. Run it again on each state that matters: a dialog open, a form with errors
   shown, a menu expanded.
3. Use `browser_tool` `snapshot` to read the accessibility tree: names, roles and states as a screen
   reader gets them. Use `browser_tool` `key Tab` to walk the focus order.
4. axe finds about a third of real problems. Always do step 3 by reading the markup too.

When there is no browser (not offered, nothing can be served, the CLI), say so in one line and
audit the markup alone.

## 3. Read the markup for these criteria

| Criterion | Look for | Fix |
| --- | --- | --- |
| 1.1.1 Non-text Content | `<img>` without `alt`; icon-only buttons and links without a name; `alt` that repeats nearby text | meaningful `alt`, `alt=""` for decoration, `aria-label` on icon buttons |
| 1.3.1 Info and Relationships | inputs without a `<label for>` (a `placeholder` is not a label); headings faked with bold text; tables without `<th>`; groups of radios without `<fieldset>`/`<legend>` | real labels, headings, table headers, fieldsets |
| 1.4.3 Contrast (Minimum) | text below 4.5:1 (3:1 for large text) against its background, including placeholder and disabled-looking text | darker colours; compute the ratio and give it |
| 1.4.11 Non-text Contrast | focus rings, input borders and icons below 3:1 | |
| 2.1.1 Keyboard | `onclick` on a `<div>` or `<span>`; custom widgets without key handlers; drag-only actions | a real `<button>` / `<a href>`, or `role`, `tabindex="0"` and Enter/Space handlers |
| 2.4.3 Focus Order, 2.4.7 Focus Visible | positive `tabindex`; `outline: none` with no replacement; dialogs that do not move or trap focus | |
| 2.4.4 Link Purpose, 2.4.6 Headings and Labels | "click here", duplicate link texts to different places | |
| 2.5.8 Target Size (Minimum) | click targets under 24 by 24 CSS pixels without spacing | |
| 3.1.1 Language of Page | `<html>` without `lang` | `lang="en"` (the page's language) |
| 3.3.1 Error Identification, 3.3.2 Labels or Instructions | errors shown only in colour; required fields not marked; no instructions for formats | |
| 4.1.2 Name, Role, Value | custom controls without a role or accessible name; `aria-*` that contradicts the element; state (`aria-expanded`, `aria-checked`) not updated | native elements first, then correct ARIA |
| 4.1.3 Status Messages | toasts and form results not announced | `role="status"` / `aria-live="polite"` |

For React, Vue and Svelte, check what the component renders, not its props: a `<Button>` that
renders a `<div>` fails 2.1.1 everywhere it is used. Check `htmlFor` in JSX, and that lint
rules (`jsx-a11y`, `vuejs-accessibility`) are not switched off for the file.

## 4. Fix when asked

When the person asked for fixes, change the markup with the smallest change that passes:
native elements over ARIA, a visible label over `aria-label`, no extra wrappers. Re-run
`browser_tool` `check-accessibility` after the change when a browser is available, and say what it
reports.

## What to answer with

A table of failures, most severe first (blocks a task for keyboard or screen-reader users
first):

| # | Criterion | Element (file:line) | Problem | Fix |
| --- | --- | --- | --- | --- |
| 1 | 1.1.1 Non-text Content | `<img src="logo.png">` signup.html:15 | no text alternative | `alt="Acme Payroll"` |

Then: how you checked (browser check, accessibility tree, markup only), what you could not
check (contrast of text over images, behaviour that needs a running app), and the passes
worth knowing (the page has a `lang`, a title, one `h1`).
