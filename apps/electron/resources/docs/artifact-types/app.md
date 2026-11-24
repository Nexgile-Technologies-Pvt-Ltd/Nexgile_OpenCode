# App artifacts (`app`, Beta)

An `app` artifact is a React app: one TSX module with `export default function App()`, for a page with state, several views or real interaction. When it is saved, the app compiles it into one self-contained page that runs in the same sandbox as an `html` page, offline.

**How it is saved.** `create_artifact` and `update_artifact` compile the module before the version is written. When it does not build (a syntax error, an import outside the list below, no default export), nothing is written and the result lists each error with its line, its column and the lines around it: fix them and save again. `update_artifact` edits (`old` and `new` text) apply to the TSX.

## Content format

One TSX module. Its default export is the app:

```tsx
import { useState } from 'react'

export default function App() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount(count + 1)}>Clicked {count} times</button>
}
```

The module is the version's content. The page built from it is kept beside the version, and the viewer, the render check, thumbnails and exports use that page.

The page links a design style and the kit's components (`ui.css`), and its body has the class `ui`, so the style's classes and tokens work as they do on an `html` page. The style is Studio unless a comment at the top of the module names another:

```tsx
// @style midnight
import { useState } from 'react'
```

When the app throws while it draws, the page shows the error in place of the app and reports it, so the error reaches you in the render check.

## Components: `@nexgile/ui`

An app builds its page from `@nexgile/ui`, not from its own CSS. The components draw the design style's classes (`kit:ui.css`), so the style sets every colour, font and radius in light and dark, and an app looks like an `html` page in the same style. Their props, with a line on each, are in `kit:app/nexgile-ui.d.ts`.

| Group | Components |
| --- | --- |
| Layout | `Container`, `Section`, `Grid`, `Stack`, `Row` |
| Content | `Card`, `Kpi`, `Kpis`, `Badge`, `Callout`, `Table`, `Tabs`, `Accordion`, `Progress`, `Avatar`, `AvatarGroup`, `EmptyState` |
| Inputs | `Button`, `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`, `Slider`, `RadioGroup`, `Label`, `Field` (label, hint, error) |
| Overlays | `Dialog`, `Popover`, `Tooltip`, `toast()` with `Toaster` |
| Charts | `LineChart`, `BarChart`, `AreaChart`, `PieChart`: series take the style's chart colours, and hovering shows the values |

```tsx
import { useState } from 'react'
import { Button, Card, Field, Input, LineChart, Section, toast } from '@nexgile/ui'

const weeks = [{ week: 'W1', users: 120 }, { week: 'W2', users: 180 }, { week: 'W3', users: 240 }]

export default function App() {
  const [name, setName] = useState('')
  return (
    <Section title="Team">
      <Card title="Active users">
        <LineChart label="Active users by week" data={weeks} x="week" series={[{ key: 'users', label: 'Users' }]} />
      </Card>
      <Field label="Team name" error={name.length > 40 ? 'Keep it under 40 characters.' : undefined}>
        <Input value={name} onChange={event => setName(event.currentTarget.value)} />
      </Field>
      <Button variant="primary" onClick={() => toast('Saved.', { tone: 'good' })}>Save</Button>
    </Section>
  )
}
```

Every input and overlay works from the keyboard and names itself for screen readers: give a `Field` its `label`, an icon-only `Button` its `aria-label`, a chart its `label`. Say what happened with `toast()` or a `Callout`, never `alert`.

## Tailwind classes

Tailwind classes work too (Tailwind v4): when the app is saved, the classes its strings name are compiled into the page, offline. Use them for layout and spacing around the components, or for a whole app when you would write it in Tailwind anyway. Use `@nexgile/ui` for anything interactive (dialogs, tabs, form fields, charts, toasts): the components bring the keyboard, the screen reader names and the style's look.

Colours, fonts, radii and shadows follow the design style, in light and dark, through these names:

| Classes | Draw |
| --- | --- |
| `bg-background`, `text-foreground` | the page ground and text (`--paper`, `--ink`) |
| `bg-card`, `bg-popover` | a card or panel (`--surface`) |
| `bg-primary`, `text-primary-foreground` | the accent and the text on it (`--accent`, `--accent-ink`) |
| `bg-muted`, `bg-secondary`, `text-muted-foreground` | a recessed ground and secondary text (`--well`, `--ink-muted`) |
| `bg-accent`, `text-accent-foreground` | a soft highlight, a selected row (`--accent-soft`) |
| `bg-destructive`, `border-border`, `border-input`, `ring-ring` | `--bad`, `--rule`, a field's border, `--focus` |
| `bg-surface`, `text-ink`, `text-ink-muted`, `border-rule`, `text-accent-2` | the style's own token names |
| `bg-good` / `bg-good-soft`, `bg-warn` / `bg-warn-soft`, `bg-bad` / `bg-bad-soft` | states, strong and soft |
| `bg-chart-1` … `bg-chart-8` | the chart colours |
| `font-sans`, `font-display`, `font-mono` | the style's text, title and code faces |
| `rounded-sm`, `rounded-md`, `rounded-lg` (`xl` to `3xl` scale from `lg`), `shadow-sm`, `shadow-md`, `shadow-lg` | the style's radii and shadows |

Opacity (`bg-primary/10`), states (`hover:`, `focus-visible:`), breakpoints (`sm:` to `2xl:`) and arbitrary values (`grid-cols-[6rem_1fr]`) work. Tailwind's fixed colours (`bg-white`, `text-gray-500`, `bg-blue-600`) stay the same in every style and in dark, and the render check reports one that does not read in dark: use the names above. `dark:` is rarely needed, since these names change by themselves; it follows the system and `data-theme`. Write each class whole in a string (`'bg-good-soft'`), never built from pieces (`'bg-' + tone`), or it is not compiled.

## Data: `@nexgile/artifact`

An app keeps what people enter, offers files and reads the project's files with hooks, the same capabilities an `html` page reaches through `window.nexgile`, with the same consent and limits. Don't declare anything: the app declares the capabilities of the hooks it imports when it is saved. Their types are in `kit:app/nexgile-artifact.d.ts`.

| Hook | Gives | Capability |
| --- | --- | --- |
| `useRows(collection)` | `{ rows, loading, error, readOnly, add, set, update, remove }`; `rows` are `{ id, data, updatedAt, by }`, oldest first, drawn again after every change (this app, another view, the agent) | `db` |
| `useRow(collection, id)` | `{ row, data, loading, error, readOnly, set, update, remove }` for one row | `db` |
| `useDownload()` | `{ offer({ name, mime, bytes }), busy, error }`: a Save dialog for one file | `downloads` |
| `useProjectFiles()` | `{ list({ path, recursive }), read(path, { offset, length }), readText(path), available, error }`, read-only | `files` |
| `useCapabilityError()` | `{ code, message, capability, clear }`: the app's last refusal | none |

```tsx
import { useState } from 'react'
import { useCapabilityError, useRows } from '@nexgile/artifact'

export default function App() {
  const todos = useRows<{ title: string; done: boolean }>('todos')
  const { code } = useCapabilityError()
  const [title, setTitle] = useState('')
  return (
    <main className="ui-container">
      {code === 'not_granted' && <p className="ui-callout" data-tone="warn">Saving is off: allow it in Permissions to keep your to-dos.</p>}
      <input className="ui-input" aria-label="New to-do" value={title} onChange={event => setTitle(event.currentTarget.value)} />
      <button className="ui-btn" onClick={async () => { if (await todos.add({ title, done: false })) setTitle('') }}>Add</button>
      <ul>{todos.rows.map(row => <li key={row.id}>{row.data.title}</li>)}</ul>
    </main>
  )
}
```

- Reading rows is never asked. The first write, the first file offered and the first listing are asked once; a Save dialog opens for every file. Write only when the person acts: never on load (no "add examples when the list is empty"), or the app opens on that question with its list empty. Put the first rows in with `write_rows` after `create_artifact`.
- Writes never throw: `add` resolves to the new id or `null`, the others to `true` or `false`, and the refusal is the hook's `error` and `useCapabilityError()`. Say what it needs: `not_granted` (allow it in Permissions), `read_only` (an export, a card), `stale` (reload), `rate_limited` (wait).
- Outside the viewer (an export, a card, the render check) the hooks are read-only: an export shows the rows as they were.
- Rows follow the `html` rows' limits (JSON values, a row at most 64 KB, all rows 4 MB, 64 collections). `read_rows` and `write_rows` take an app's id as they take a page's.
- An app does not save itself as a new version (`window.nexgile.artifact.publish` is refused): keep what people enter in rows.

## Rules

- Import only from `react`, `lucide-react`, `recharts`, `@nexgile/ui` and `@nexgile/artifact` (React's own `react/jsx-runtime`, `react-dom` and `react-dom/client` work too). Anything else, a file path or an address is refused when it is saved, and nothing loads from the network.
- At most 300 KB of TSX, and the built page at most 5 MB.
- One file: no other modules, no CSS files. Style with `@nexgile/ui`, the design style's classes or Tailwind classes.
- Choose `app` over `html` only when the page keeps state, has several views or real interaction; a page to read stays `html`.

## Examples

### 1. A counter

The module above: one piece of state and a button.

### 2. Tabs

`useState` holds the open tab; each tab is a section of the same module.

### 3. A chart

A `LineChart` from `recharts` drawn from an array written in the module.
