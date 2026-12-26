# App artifacts (`app`, Beta)

An `app` artifact is a React app: one TSX module with `export default function App()`. When it is saved, the app compiles it into one self-contained page that runs in the same sandbox as an `html` page, offline.

## App or html

| The page | Type |
| --- | --- |
| Keeps state, has several views or steps, takes inputs that change what it shows, or is used as a tool: a tracker, a calculator, a quiz, a form in steps, a dashboard with filters | `app` |
| Is mostly read: a report, a landing page, an explainer, a comparison, a dashboard of fixed numbers | `html` on a template |
| Shows numbers that refresh from a source on a schedule | `data` |

When `app` is not among the types you may make, make the page `html` with `kit:ui.js` for its interaction.

## Start from a starter

Five finished apps show the structure, the components and the states. Get one's source with `create_artifact { type: "app", template: "<starter>" }` (nothing is made), keep its structure and components, and write the request's own content, data and words in place of every example. Drop what the request has no use for, add what it needs.

| Starter | Use it for |
| --- | --- |
| `tool-calculator` | Inputs that compute results as they change: savings, ROI, pricing, a budget |
| `tool-tracker` | Items with a status and an owner, added, searched, filtered and changed, kept in rows (`useRows`) |
| `dashboard-interactive` | Numbers people slice: filters that change the KPIs, charts and table |
| `quiz` | A quiz, a self-check or a flashcard round with feedback and a score |
| `form-wizard` | A sign-up, request or intake form in steps, checked before each step |

## Content format

One TSX module; its default export is the app. The module is the version's content: `update_artifact` edits (`old` and `new`) apply to it. The page built from it is kept beside the version, and the viewer, the render check, thumbnails and exports use that page.

**How it is saved.** `create_artifact` and `update_artifact` compile the module before the version is written. When it does not build (a syntax error, an import outside the list below, no default export), nothing is written and the result lists each error with its line, column and the lines around it: fix them and save again.

**The style.** The page links a design style and the kit's components (`kit:ui.css`) and its body has the class `ui`, so every component follows the style in light and dark. A comment at the very top picks the style; Studio when there is none:

```tsx
// @style botanical
import { useState } from 'react'
```

Pick the style for the subject and the reader, not the one a starter is shown in and not the one used last: a starter gives the structure, its `@style` is an example. The twelve styles: `studio`, `editorial`, `executive`, `midnight`, `aurora`, `bold`, `paper`, `terminal`, `botanical`, `sunset`, `nordic`, `mono` (`create_artifact { type: "html", style }` describes one). On `mono` the one colour is `var(--accent-2)`: give the key figure `style={{ color: 'var(--accent-2)' }}`.

**Errors.** When the app throws while it draws, the page shows the error in place of the app and reports it, so it reaches you in the render check. The check also clicks each button once and tells you which one throws, says when the app renders nothing, and gives React's advice (a list without `key`, an input with `value` and no `onChange`). Fix what it lists in one update.

## Imports

Only these, pinned in the offline kit:

- `react` 18.3.1 (`useState`, `useMemo`, `useReducer`, `useRef`, `useEffect` …) and `react-dom` 18.3.1 (`createPortal`; `react-dom/client`)
- `@nexgile/ui` 1.0.0: the components below
- `lucide-react` 0.561.0: icons, `import { Plus, Trash2 } from 'lucide-react'`, drawn `<Plus size={18} aria-hidden="true" />` beside words; only the icons imported are built in
- `recharts` 3.10.1: for a chart `@nexgile/ui` has no wrapper for (scatter, radar, composed); its colours must be tokens, `stroke="var(--chart-1)"`
- `@nexgile/artifact` 1.0.0: hooks that keep what people enter in rows, offer a file and read the project's files (see Data, below)

Anything else, a file path or an address is refused, and nothing loads from the network.

## `@nexgile/ui`

Build the page from these, not from your own CSS: they draw the style's classes, so the style sets every colour, font, radius and shadow. The starters use most of them. For the props of each, with a line on every one: `create_artifact { type: "app", template: "kit:app/nexgile-ui.d.ts" }` (nothing is made). The kit is in no folder: never search the disk for it.

| Group | Components and the props that matter |
| --- | --- |
| Layout | `Section` (`eyebrow`, `title`, `description`, `actions` beside the title, `tone` alt/accent, `width` narrow/wide, `tight`): one band of the page, already at the page's width with phone margins. `Grid` (`cols`, or `min` column width; folds on phones), `Stack` (`gap` 1 to 9), `Row` (`gap`, `justify="between"`; wraps), `Container` (`size`) |
| Content | `Card` (`title`, `description`, `actions`, `variant`), `Kpi` (`label`, `value`, `unit`, `delta`, `trend`, `deltaTone`, `foot`, `icon`, `variant` accent/tinted/bar) in `Kpis` (`min`), `Badge` (`tone`, `dot`), `Callout` (`tone`, `title`, `icon`), `Table` (`columns` with `key`, `header`, `align`, `sortable`, `render`, `sortValue`; `rows`, `rowKey`, `caption`, `defaultSort`, `empty`), `Tabs` (`items`, `label`), `Accordion`, `Progress` (`label` required, `valueText`), `Avatar`, `AvatarGroup`, `EmptyState` (`icon`, `title`, `description`, `action`) |
| Inputs | `Button` (`variant` primary/soft/ghost/inverse, `size`, `icon`, `loading`; type `button` unless set), `Field` (`label`, `hint`, `error`, `required`) around one `Input` (`prefix`, `suffix`), `Textarea`, `Select` (`options`, `placeholder`, `onValueChange`) or `Slider` (`onValueChange`, `valueText`); `Checkbox` and `Switch` (`label`, `onCheckedChange`), `RadioGroup` (`label`, `options` with `description`, `orientation`) |
| Overlays | `Dialog` (`trigger`, `title`, `description`, `footer` given `close`, or `open` with `onOpenChange`), `Popover`, `Tooltip`, `toast(message, { tone, title })` with one `<Toaster />` |
| Charts | `LineChart`, `BarChart`, `AreaChart` (`data`, `x`, `series`, `valueFormat`, `stacked`), `PieChart` (`nameKey`, `valueKey`, `donut`); every one needs `label`. Series take the style's chart colours in turn and hovering shows the values |

Tones are `accent`, `good`, `warn`, `bad`, `neutral`. Type and helper classes from `kit:ui.css` work on plain elements: `ui-h1` … `ui-h4`, `ui-lead`, `ui-small`, `ui-muted`, `ui-form`, `ui-steps ui-steps--progress` (a stepper), `ui-visually-hidden`.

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

An app keeps what people enter, offers files, reads the project's files and asks the AI model with hooks, the same capabilities an `html` page reaches through `window.nexgile`, with the same consent and limits. Don't declare anything: the app declares the capabilities of the hooks it imports when it is saved. Their types: `create_artifact { type: "app", template: "kit:app/nexgile-artifact.d.ts" }`.

| Hook | Gives | Capability |
| --- | --- | --- |
| `useRows(collection)` | `{ rows, loading, error, readOnly, add, set, update, remove }`; `rows` are `{ id, data, updatedAt, by }`, oldest first, drawn again after every change (this app, another view, the agent) | `db` |
| `useRow(collection, id)` | `{ row, data, loading, error, readOnly, set, update, remove }` for one row | `db` |
| `useDownload()` | `{ offer({ name, mime, bytes }), busy, error }`: a Save dialog for one file | `downloads` |
| `useProjectFiles()` | `{ list({ path, recursive }), read(path, { offset, length }), readText(path), available, error }`, read-only | `files` |
| `useAi()` | `{ complete({ prompt, system, maxTokens }), busy, error, available }`: the answer's text, or `null` when refused | `ai` |
| `useCapabilityError()` | `{ code, message, capability, clear }`: the app's last refusal | none |

A hook gives these names and no other: an app that reads another one (`rows.ready`) is refused when it is saved.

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
- Outside the viewer (an export, a card, the render check, a compare preview, a page published to Claude) the hooks are read-only: an export and a compare preview show the rows kept. A copy sent with Send a copy holds no rows (they can be private), and says so.
- Rows follow the `html` rows' limits (JSON values, a row at most 64 KB, all rows 4 MB, 64 collections). `read_rows` and `write_rows` take an app's id as they take a page's.
- An app does not save itself as a new version (`window.nexgile.artifact.publish` is refused): keep what people enter in rows.

### Asking the AI model: `useAi`

A summariser, a quiz maker or a rewrite asks the person's AI model, on their own connection. Text in, text out: the model gets the prompt and `system` only (no tools, files, web or chat history), and the app gets the answer's text. A prompt at most 32 KB, `maxTokens` at most 4,000 (the default), 10 calls a minute and 200 a day per artifact; the first call is asked once.

```tsx
import { useState } from 'react'
import { useAi } from '@nexgile/artifact'

export default function App() {
  const ai = useAi()
  const [notes, setNotes] = useState('')
  const [summary, setSummary] = useState('')
  return (
    <main className="ui-container">
      <textarea className="ui-textarea" aria-label="Notes" value={notes} onChange={event => setNotes(event.currentTarget.value)} />
      <button className="ui-btn" disabled={ai.busy || !notes.trim()} onClick={async () => setSummary((await ai.complete({ prompt: `Summarise in 3 bullets:\n${notes}`, maxTokens: 300 })) ?? '')}>
        {ai.busy ? 'Summarising…' : 'Summarise'}
      </button>
      {ai.error && <p className="ui-callout" data-tone="warn">{ai.error.code === 'not_granted' ? 'Allow the AI model in Permissions to summarise.' : `No summary: ${ai.error.message}`}</p>}
      <p className="ui-prose">{summary}</p>
    </main>
  )
}
```

- Call `complete` from the person's action (a click, a submit), never on load: the first call asks, and each call costs the person tokens.
- Show the answer as text in JSX (never `dangerouslySetInnerHTML`). When `system` asks for JSON, parse it in a `try` and say so when the answer is not JSON.
- `error.code`: `not_granted`, `rate_limited` (a minute's or the day's calls), `too_large`, `refused` (the prompt held a credential), `unavailable` (no model set up, or an export, a card, the render check: `available` is false there), `failed`.

## Rules

- **Complete at rest.** The first view shows the real thing: example rows, a filled calculator, the first question. Never a blank page waiting for input. Every list has an empty state that says what to do.
- **Example data is marked.** Data you made up to show the tool (not the person's) carries a `Badge` "Example data" or "Example items", and a tracker offers a way to clear it.
- **No figure the person did not give.** When the person gave the numbers, a delta, target, comparison or trend ("+8.9% vs Q2", "above target") appears only if they or a source gave it: leave the starter's delta and target out. A total or share worked out from their numbers is fine.
- **Inputs are checked where they are.** A `Field`'s `error` says what is wrong and how to fix it ("Write an email address, like ana@example.com"); results that need a valid value hide behind a `Callout` until it is fixed. Never `alert`, `confirm` or `prompt`: say what happened with `toast()` or a `Callout`, and ask in a `Dialog`.
- **Phone width.** It works at 390 px and 1280 px with no sideways scroll: use `Section`, `Grid`, `Row` and `Kpis`, which fold; give a flexible box `minWidth: 0`; nothing fixed wider than 390 px. Only a `Table` scrolls sideways, in its own box.
- **No network, no storage.** No `fetch`, `XMLHttpRequest`, `WebSocket`, `localStorage` or `indexedDB`; pictures only as `data:` URIs. Nothing is written as the page loads.
- **Accessible.** Every control has a label (`Field`, `label` props, an icon-only `Button`'s `aria-label`), every chart and `Progress` a `label`, and a step change moves focus to the new step's heading.
- **Colour through tokens.** No colour written in place: the components carry the style. In your own `style`, only tokens (`var(--accent)`, `var(--ink-muted)`, `var(--chart-2)` …).
- One file, at most 300 KB of TSX; the built page at most 5 MB. Style with `@nexgile/ui`, the design style's classes or Tailwind classes, never a CSS file.

## Examples

### 1. A checklist (state and an empty state)

```tsx
// @style nordic
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Badge, Button, Card, Checkbox, EmptyState, Input, Row, Section, Stack } from '@nexgile/ui'

const EXAMPLES = ['Pack the chargers', 'Print the tickets', 'Water the plants']

export default function App() {
  const [items, setItems] = useState(EXAMPLES.map((text, id) => ({ id, text, done: false })))
  const [text, setText] = useState('')
  const add = () => {
    if (!text.trim()) return
    setItems([...items, { id: Date.now(), text: text.trim(), done: false }])
    setText('')
  }
  return (
    <Section width="narrow" eyebrow="Checklist" title="Before the trip">
      <Card title={`${items.filter(item => item.done).length} of ${items.length} done`} actions={<Badge tone="warn">Example items</Badge>}>
        <Stack gap={4}>
          {items.length === 0 ? (
            <EmptyState title="Nothing on the list" description="Add the first thing to do." />
          ) : (
            items.map(item => (
              <Checkbox key={item.id} label={item.text} checked={item.done} onCheckedChange={done => setItems(items.map(each => (each.id === item.id ? { ...each, done } : each)))} />
            ))
          )}
          <form onSubmit={event => { event.preventDefault(); add() }}>
            <Row>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <Input aria-label="New item" value={text} onChange={event => setText(event.currentTarget.value)} placeholder="Add something" />
              </div>
              <Button type="submit" icon={<Plus size={18} aria-hidden="true" />}>Add</Button>
            </Row>
          </form>
        </Stack>
      </Card>
    </Section>
  )
}
```

### 2. Views in tabs

`Tabs` keeps one view at a time; each tab's `content` is a component of the same module. Hold the shared data in `App` and pass it down, so a change in one view shows in the others.

```tsx
<Tabs label="Budget" items={[
  { value: 'plan', label: 'Plan', content: <Plan rows={rows} onChange={setRows} /> },
  { value: 'chart', label: 'Chart', content: <BarChart label="Spend by category" data={rows} x="category" series={['amount']} /> },
]} />
```

### 3. A filter that drives the figures

Derive everything shown from the state with `useMemo`, so the KPIs, the chart and the table never disagree:

```tsx
const [region, setRegion] = useState('all')
const rows = useMemo(() => SALES.filter(row => region === 'all' || row.region === region), [region])
const total = rows.reduce((sum, row) => sum + row.amount, 0)
// <Field label="Region"><Select value={region} onValueChange={setRegion} options={REGIONS} /></Field>
// <Kpi label="Revenue" value={money(total)} />  <LineChart data={byMonth(rows)} … />  <Table rows={rows} … />
```
