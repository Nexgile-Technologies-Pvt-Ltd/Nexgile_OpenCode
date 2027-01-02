/**
 * What an agent says, as cards of Teams (CHN-2). An answer is Markdown, and a card shows of that only a little: no heading, no table and no code
 * in a text (https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-format, read on 28 December 2026). So a
 * program reads the Markdown, and makes each of its parts with an element that Teams has. Every text goes in as a plain run (`TextRun`), in which
 * no sign means anything: what somebody has typed is shown as it was typed.
 *
 * An approval or a question (`AskCard`) has rows, fields and buttons of its own. Teams colours no button: "Positive or destructive action styling isn't
 * supported", so the one that most people press is the first.
 *
 * A picture of an answer is not loaded, but named with its address. Otherwise whoever brings an agent to write one hears what stands in its address.
 */
import type { MarkedToken, Tokens } from 'marked'
import { fieldId } from '../calls.ts'
import type { AskCard, Button, CardField, Message } from '../channel.ts'
import { type Chart, drawable } from '../chart.ts'
import { addressIn, linesOf, namedIn, piecesOf, readable, type Run, tokensOf, wordsOf } from '../markdown.ts'

export type CardElement = { type: string } & Record<string, unknown>
export interface Card {
  type: 'AdaptiveCard'
  version: '1.5'
  body: CardElement[]
  actions?: object[]
  msteams?: { width: 'Full' }
}

/** Teams takes a message up to 100 KB in UTF-16, with everything around it. A part is read on a phone, so it stays far below that. */
const MOST_OF_A_PART = 24_000
/** More of them do not fit beside each other, and least of all on a phone. */
const MOST_COLUMNS = 6
/** Teams shows no more of them. */
const MOST_BUTTONS = 6
const DEEPEST_LIST = 4
/** So many columns have room for their numbers above them. */
const FEW_COLUMNS = 8

const inline = ({ text, bold, italic, struck, underlined, code, link }: Run, more: Record<string, unknown>): object => ({
  type: 'TextRun', text, ...(bold && { weight: 'Bolder' }), ...(italic && { italic: true }), ...(struck && { strikethrough: true }), ...(underlined && { underline: true }), ...(code && { fontType: 'Monospace' }),
  ...(link !== undefined && { color: 'Accent', selectAction: { type: 'Action.OpenUrl', url: link } }), ...more,
})
/** An element for each line: a line that ends within a run is not shown everywhere. */
const textOf = (lines: readonly Run[][], more: Record<string, unknown> = {}, runs: Record<string, unknown> = {}): CardElement[] =>
  lines.filter((line) => line.length > 0).map((line, i) => ({ type: 'RichTextBlock', inlines: line.map((run) => inline(run, runs)), ...(i > 0 && { spacing: 'None' }), ...more }))

// ── parts of a text ────────────────────────────────────────────────────

/** A text block reads some Markdown. One of these signs in it would not be shown. */
const HAS_SIGNS = /[*_[\]\\`<>~#&]|^\s*(?:\d+[.)]|[-+])\s/
const SIZES = ['Large', 'Medium', 'Default'] as const

function heading(lines: readonly Run[][], depth: number): CardElement[] {
  const text = wordsOf(lines)
  const size = SIZES[Math.min(depth, SIZES.length) - 1]!
  // only a text block can be a heading for a screen reader
  if (!HAS_SIGNS.test(text) && !lines.flat().some(({ link }) => link !== undefined)) return [{ type: 'TextBlock', text, size, weight: 'Bolder', style: 'heading', wrap: true, spacing: 'Medium' }]
  return textOf(lines, { spacing: 'Medium' }, { size, weight: 'Bolder' })
}

/** The spaces in front stay: without them, some languages say something else. */
const codeLine = (line: string): string => line.replaceAll('\t', '    ').replace(/^ +/, (spaces) => '\u00a0'.repeat(spaces.length)) || '\u00a0'

function code(text: string): CardElement {
  return { type: 'Container', style: 'emphasis', items: text.split('\n').map((line, i) => ({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text: codeLine(line), fontType: 'Monospace', size: 'Small' }], ...(i > 0 && { spacing: 'None' }) })) }
}

function table({ header, rows, align }: Tokens.Table, sources: Message['sources']): CardElement[] {
  const side = (i: number): Record<string, unknown> => (align[i] === 'right' ? { horizontalAlignment: 'Right' } : align[i] === 'center' ? { horizontalAlignment: 'Center' } : {})
  const heads = header.map(({ tokens }) => linesOf(tokens, sources))
  if (header.length > MOST_COLUMNS) {
    // a block for each row, with the name of the column before each value
    return rows.map((row) => ({
      type: 'Container', separator: true, spacing: 'Small',
      items: row.flatMap(({ tokens }, i) => {
        const [first = [], ...rest] = linesOf(tokens, sources)
        const name = wordsOf(heads[i] ?? [])
        return textOf([[...(name === '' ? [] : [{ text: `${name}: `, bold: true as const }]), ...first], ...rest], { spacing: 'None' })
      }),
    }))
  }
  const cell = (lines: readonly Run[][], i: number, runs = {}): CardElement => ({ type: 'TableCell', items: lines.flat().length === 0 ? textOf([[{ text: '\u00a0' }]]) : textOf(lines, side(i), runs) })
  return [{
    type: 'Table', columns: header.map(() => ({ width: 1 })),
    rows: [{ type: 'TableRow', style: 'emphasis', cells: heads.map((lines, i) => cell(lines, i, { weight: 'Bolder' })) }, ...rows.map((row) => ({ type: 'TableRow', cells: row.map(({ tokens }, i) => cell(linesOf(tokens, sources), i)) }))],
  }]
}

function list({ items, ordered, start }: Tokens.List, sources: Message['sources'], depth: number): CardElement[] {
  return items.flatMap(({ tokens, task, checked }, i): CardElement[] => {
    const sign = `${ordered ? `${Number(start || 1) + i}.` : depth % 2 === 0 ? '•' : '◦'}${task ? (checked ? ' ☑' : ' ☐') : ''}`
    const inner = elementsOf(tokens as MarkedToken[], sources, depth + 1)
    const items = inner.length === 0 ? textOf([[{ text: '\u00a0' }]]) : inner
    if (depth >= DEEPEST_LIST) return [...textOf([[{ text: sign }]]), ...items]
    return [{ type: 'ColumnSet', spacing: 'Small', columns: [{ type: 'Column', width: 'auto', items: textOf([[{ text: sign }]]) }, { type: 'Column', width: 'stretch', spacing: 'Small', items }] }]
  })
}

function elementsOf(tokens: readonly MarkedToken[], sources: Message['sources'], depth = 0): CardElement[] {
  /** A line across stands above what comes next. */
  let isBelowLine = false
  return tokens.flatMap((token): CardElement[] => {
    if (token.type === 'hr') isBelowLine = true
    const [first, ...rest] = elementsOfOne(token, sources, depth)
    if (first === undefined) return []
    const all = isBelowLine ? [{ ...first, separator: true, spacing: 'Medium' }, ...rest] : [first, ...rest]
    isBelowLine = false
    return all
  })
}

function elementsOfOne(token: MarkedToken, sources: Message['sources'], depth: number): CardElement[] {
  switch (token.type) {
    case 'space': case 'def': case 'hr': case 'checkbox': return []
    case 'heading': return heading(linesOf(token.tokens, sources), token.depth)
    case 'code': return [code(token.text)]
    case 'table': return table(token, sources)
    case 'list': return list(token, sources, depth)
    case 'blockquote': return [{ type: 'Container', style: 'emphasis', items: elementsOf(token.tokens as MarkedToken[], sources, depth) }]
    // it is shown as it was written
    case 'html': return textOf(token.text.trim().split('\n').map((text) => [{ text: readable(text) }]))
    default: return textOf(linesOf('tokens' in token && token.tokens ? token.tokens : [token], sources))
  }
}

// ── a message ──────────────────────────────────────────────────────────

/** `isMain` shows nowhere: "Positive or destructive action styling is not supported in Adaptive Cards on the Teams platform" (https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-reference). */
const action = (button: Button): object => ('link' in button ? { type: 'Action.OpenUrl', title: button.label, url: button.link } : { type: 'Action.Submit', title: button.label, data: { choice: button.choice } })

/** `1 Invoice inv-1001 · 2 Refund rules, page 3`. A text that names none of them rests on all of them. */
function listed(text: string, sources: NonNullable<Message['sources']>): CardElement[] {
  const named = namedIn(text, sources)
  const shown = named.length > 0 ? named : sources.map((_, i) => i + 1)
  const inlines = shown.flatMap((number, i) => {
    const { title, link } = sources[number - 1]!
    const address = addressIn(link ?? '')
    return [...(i > 0 ? [inline({ text: '  ·  ' }, { size: 'Small', isSubtle: true })] : []), inline({ text: `${number} ${title}`, ...(address !== null && { link: address }) }, { size: 'Small', ...(address === null && { isSubtle: true }) })]
  })
  return inlines.length === 0 ? [] : [{ type: 'RichTextBlock', separator: true, spacing: 'Medium', inlines }]
}

/** Every line of a text of the package or of a person, without any sign that means something. */
const said = (text: string, more: Record<string, unknown> = {}, runs: Record<string, unknown> = {}): CardElement[] => textOf(text.split(/\r?\n/).filter((line) => line.trim() !== '').map((line) => [{ text: line }]), more, runs)

function inputOf(field: CardField): CardElement {
  const { name, label, hint, isRequired, value } = field
  const all = { id: fieldId(name), label: hint === undefined ? label : `${label} (${hint})`, ...(value !== undefined && value !== '' && { value }), ...(isRequired && { isRequired, errorMessage: label }) }
  switch (field.kind) {
    case 'text': return { type: 'Input.Text', ...all, maxLength: field.longest, ...(field.isLong && { isMultiline: true }) }
    case 'date': return { type: 'Input.Date', ...all }
    case 'time': return { type: 'Input.Time', ...all }
    default: return { type: 'Input.ChoiceSet', ...all, wrap: true, choices: field.options.map(({ value, label }) => ({ title: label, value })), ...(field.kind === 'choices' ? { isMultiSelect: true, style: 'expanded' } : { style: field.options.length <= 4 ? 'expanded' : 'compact' }) }
  }
}

function askBody({ title, asked, text, rows, notes, problem, fields }: AskCard): CardElement[] {
  const column = (width: string | number, items: CardElement[]) => ({ type: 'Column', width, items })
  const head = heading([[{ text: title }]], 2)
  return [
    ...(asked === null ? head : [{ type: 'ColumnSet', columns: [column('stretch', head), column('auto', said(asked, { horizontalAlignment: 'Right' }, { size: 'Small', weight: 'Bolder', color: 'Warning' }))] }]),
    ...(text === undefined ? [] : said(text)),
    ...rows.map(({ name, value }) => ({ type: 'ColumnSet', separator: true, spacing: 'Small', columns: [column(1, said(name, {}, { isSubtle: true })), column(3, said(value))] })),
    ...notes.flatMap((note) => said(note, { spacing: 'Small' }, { isSubtle: true, size: 'Small' })),
    ...(problem === undefined ? [] : [{ type: 'Container', style: 'attention', bleed: true, items: said(problem, {}, { weight: 'Bolder' }) }]),
    ...fields.map(inputOf),
  ]
}

/**
 * Teams draws it (https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/charts-in-adaptive-cards, read on 1 January 2027), and a client that does not know the
 * element leaves it out. Always columns, also for a time: its lines do not draw names below them on every phone.
 */
function chartOf(chart: Chart): CardElement[] {
  const drawn = drawable(chart)
  if (!drawn) return []
  const { title, labels, series } = drawn
  return [{
    type: 'Chart.VerticalBar.Grouped', title, spacing: 'Medium', fallback: 'drop', ...(labels.length * series.length <= FEW_COLUMNS && { showBarValues: true }),
    data: series.map(({ name, values }) => ({ legend: name, values: labels.map((x, i) => ({ x, y: values[i]! })) })),
  }]
}

/**
 * The card of a bot that works on tasks (Cowork, DOR-6). It says the same as the message of Slack, in the same order, and has all of its buttons: Teams
 * shows six in the row below a card, so more of them stand in rows within it. `key`: the message is found again by it.
 */
export function workCard(message: Message, key: string): Card {
  const { buttons = [] } = message
  const { actions: _, ...card } = cardOf({ ...message, agent: undefined, buttons: [] })
  const rows = Array.from({ length: Math.ceil(buttons.length / MOST_BUTTONS) }, (_, i) => buttons.slice(i * MOST_BUTTONS, (i + 1) * MOST_BUTTONS).map(action))
  const [first = { type: 'TextBlock', text: '…' }, ...rest] = card.body
  return { ...card, body: [{ ...first, ...(key !== '' && { id: key }) }, ...rest, ...(rows.length > 1 ? rows.map((actions) => ({ type: 'ActionSet', actions })) : [])], ...(rows.length === 1 && { actions: rows[0] }) }
}

export function cardOf({ text, agent, sources = [], buttons = [], card, chart }: Message): Card {
  if (card) return { type: 'AdaptiveCard', version: '1.5', body: askBody(card), ...(buttons.length > 0 && { actions: buttons.slice(0, MOST_BUTTONS).map(action) }) }
  const tokens = tokensOf(text)
  const body = [...(agent === undefined ? [] : heading([[{ text: agent }]], 2)), ...elementsOf(tokens, sources), ...(chart ? chartOf(chart) : []), ...listed(text, sources)]
  const isWide = tokens.some(({ type }) => type === 'table' || type === 'code')
  return { type: 'AdaptiveCard', version: '1.5', body, ...(buttons.length > 0 && { actions: buttons.slice(0, MOST_BUTTONS).map(action) }), ...(isWide && { msteams: { width: 'Full' } }) }
}

/** A long text in pieces of which each fits into a card. */
export const cardTexts = (text: string, sources: Message['sources'], most = MOST_OF_A_PART): string[] =>
  piecesOf(text, { most, sizeOf: (part) => JSON.stringify(elementsOf(tokensOf(part), sources)).length })
