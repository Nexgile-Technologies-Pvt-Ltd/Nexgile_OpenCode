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
| `tool-tracker` | Items with a status and an owner, added, searched, filtered and changed |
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

**Errors.** When the app throws while it draws, the page shows the error in place of the app and reports it, so it reaches you in the render check.

## Imports

Only these, pinned in the offline kit:

- `react` 18.3.1 (`useState`, `useMemo`, `useReducer`, `useRef`, `useEffect` …) and `react-dom` 18.3.1 (`createPortal`; `react-dom/client`)
- `@nexgile/ui` 1.0.0: the components below
- `lucide-react` 0.561.0: icons, `import { Plus, Trash2 } from 'lucide-react'`, drawn `<Plus size={18} aria-hidden="true" />` beside words; only the icons imported are built in
- `recharts` 3.10.1: for a chart `@nexgile/ui` has no wrapper for (scatter, radar, composed); its colours must be tokens, `stroke="var(--chart-1)"`
- `@nexgile/artifact`: allowed, but not in this build yet, so an import of it is refused. Until it ships, an app keeps what people enter in React state for as long as the page is open, and says so in a line under the tool.

Anything else, a file path or an address is refused, and nothing loads from the network.

## `@nexgile/ui`

Build the page from these, not from your own CSS: they draw the style's classes, so the style sets every colour, font, radius and shadow. Props, with a line on each, are in `kit:app/nexgile-ui.d.ts`; the starters use most of them.

| Group | Components and the props that matter |
| --- | --- |
| Layout | `Section` (`eyebrow`, `title`, `description`, `tone` alt/accent, `width` narrow/wide, `tight`): one band of the page, already at the page's width with phone margins. `Grid` (`cols`, or `min` column width; folds on phones), `Stack` (`gap` 1 to 9), `Row` (`gap`, `justify="between"`; wraps), `Container` (`size`) |
| Content | `Card` (`title`, `description`, `actions`, `variant`), `Kpi` (`label`, `value`, `unit`, `delta`, `trend`, `deltaTone`, `foot`, `icon`, `variant` accent/tinted/bar) in `Kpis` (`min`), `Badge` (`tone`, `dot`), `Callout` (`tone`, `title`, `icon`), `Table` (`columns` with `key`, `header`, `align`, `sortable`, `render`, `sortValue`; `rows`, `rowKey`, `caption`, `defaultSort`, `empty`), `Tabs` (`items`, `label`), `Accordion`, `Progress` (`label` required, `valueText`), `Avatar`, `AvatarGroup`, `EmptyState` (`icon`, `title`, `description`, `action`) |
| Inputs | `Button` (`variant` primary/soft/ghost/inverse, `size`, `icon`, `loading`; type `button` unless set), `Field` (`label`, `hint`, `error`, `required`) around one `Input` (`prefix`, `suffix`), `Textarea`, `Select` (`options`, `placeholder`, `onValueChange`) or `Slider` (`onValueChange`, `valueText`); `Checkbox` and `Switch` (`label`, `onCheckedChange`), `RadioGroup` (`label`, `options` with `description`, `orientation`) |
| Overlays | `Dialog` (`trigger`, `title`, `description`, `footer` given `close`, or `open` with `onOpenChange`), `Popover`, `Tooltip`, `toast(message, { tone, title })` with one `<Toaster />` |
| Charts | `LineChart`, `BarChart`, `AreaChart` (`data`, `x`, `series`, `valueFormat`, `stacked`), `PieChart` (`nameKey`, `valueKey`, `donut`); every one needs `label`. Series take the style's chart colours in turn and hovering shows the values |

Tones are `accent`, `good`, `warn`, `bad`, `neutral`. Type and helper classes from `kit:ui.css` work on plain elements: `ui-h1` … `ui-h4`, `ui-lead`, `ui-small`, `ui-muted`, `ui-form`, `ui-steps ui-steps--progress` (a stepper), `ui-visually-hidden`.

## Rules

- **Complete at rest.** The first view shows the real thing: example rows, a filled calculator, the first question. Never a blank page waiting for input. Every list has an empty state that says what to do.
- **Example data is marked.** Data you made up to show the tool (not the person's) carries a `Badge` "Example data" or "Example items", and a tracker offers a way to clear it.
- **Inputs are checked where they are.** A `Field`'s `error` says what is wrong and how to fix it ("Write an email address, like ana@example.com"); results that need a valid value hide behind a `Callout` until it is fixed. Never `alert`, `confirm` or `prompt`: say what happened with `toast()` or a `Callout`, and ask in a `Dialog`.
- **Phone width.** It works at 390 px and 1280 px with no sideways scroll: use `Section`, `Grid`, `Row` and `Kpis`, which fold; give a flexible box `minWidth: 0`; nothing fixed wider than 390 px. Only a `Table` scrolls sideways, in its own box.
- **No network, no storage.** No `fetch`, `XMLHttpRequest`, `WebSocket`, `localStorage` or `indexedDB`; pictures only as `data:` URIs. Nothing is written as the page loads.
- **Accessible.** Every control has a label (`Field`, `label` props, an icon-only `Button`'s `aria-label`), every chart and `Progress` a `label`, and a step change moves focus to the new step's heading.
- **Colour through tokens.** No colour written in place: the components carry the style. In your own `style`, only tokens (`var(--accent)`, `var(--ink-muted)`, `var(--chart-2)` …).
- One file, at most 300 KB of TSX; the built page at most 5 MB.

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
