# Design systems

Artifacts (documents, decks, dashboards, pages, designs) look like your project when it has a design system. The agent uses one design system for everything it makes, the first it finds of:

1. **Your words.** A colour, font or look you name in the message wins for what it names.
2. **The folder's design system:** `.nexgile/design-system/` in the chat's folder (a project's folder, a thread's worktree).
3. **The tokens the folder's code defines:** its Tailwind config, CSS custom properties and theme files (`theme.ts`, `tokens.json`, `*.tokens.json`, MUI themes). These are the app's own look: they are used for a page or design that shows the app. A report, deck or dashboard uses the next design system when there is one.
4. **Your default:** `design-system/` in the app's config folder (`~/.nexgile-opencode/design-system/`, `%USERPROFILE%\.nexgile-opencode\design-system\` on Windows).
5. **The machine default** an administrator sets: `/etc/nexgile/design-system/` on Linux, `/Library/Application Support/Nexgile/design-system/` on macOS, `%PROGRAMDATA%\Nexgile\design-system\` on Windows.

With none of these, the agent picks a look for the subject (see the artifacts guide).

Nothing is fetched and nothing is run to read a design system: files are read as text. Folders that the project's `.gitignore` files leave out, such as a build's output, are not looked in. The same lookup runs in chats, project chats, threads and scheduled runs.

## The folder format

```
design-system/
  design-system.json   name, where it came from (builtFrom), logo, components
  tokens.json          colours for the light and dark theme, fonts, type sizes, spacing, radius, shadows
  README.md            the brand book, for people
  assets/              the logo
```

`tokens.json`:

```json
{
  "themes": {
    "light": { "primary": "#0F766E", "background": "#FFFFFF", "foreground": "#0F172A" },
    "dark": { "primary": "#5EEAD4", "background": "#0B1120" }
  },
  "fonts": { "sans": ["Inter", "system-ui", "sans-serif"], "heading": ["Fraunces", "serif"] },
  "type": { "base": "1rem" },
  "spacing": { "4": "1rem" },
  "radius": { "md": "0.5rem" },
  "shadow": { "card": "0 1px 2px rgb(0 0 0 / 0.08)" }
}
```

Values are copied exactly as written. Two files that write the same value in another letter case or spacing (`#0F766E` and `#0f766e`) do not disagree.

## How artifacts use it

- **Colours** map to the artifact tokens by name: `primary`, `brand` or `accent` is the accent; `background`/`surface` the paper; `foreground`/`text` the ink; `muted-foreground` the muted ink; `border` the rule. Other colours are extra brand colours (charts, a second accent).
- **Fonts** are named first, as written. A page loads a face only from the bundled kit; a family the kit does not have falls back to the kit family of its kind (Literata for serif, IBM Plex Sans for sans, IBM Plex Mono for mono).
- **Radius** sets the corner radius of cards, slides and tiles.
- The render check reports colours an artifact writes that the design system does not have (white, black and greys are always allowed).
- The design system is looked up in the chat's folder (a project's folder, a thread's worktree, a scheduled run's folder) each time the agent makes or changes an artifact. The guide the agent reads before making a page, a deck, a design or a dashboard names it, with a starter: the CSS variables for a page, the deck or design `"theme"`, the series colours for a dashboard.
- A deck written without a `"theme"` gets the design system's theme as its first key, so it looks like the project in the viewer and in PowerPoint and PDF exports.

## Settings → Creations → Design system

Shows the design system in use for the chat's folder (or a folder you choose): each colour with a swatch, each font with the kit face it uses, sizes, and the file every value came from.

- **Save as my default** copies it to your default, so folders without their own design system use it.
- **Edit** opens its `tokens.json`. For the tokens from a folder's code, the folder's `.nexgile/design-system/` is written first (the folder must be trusted).
