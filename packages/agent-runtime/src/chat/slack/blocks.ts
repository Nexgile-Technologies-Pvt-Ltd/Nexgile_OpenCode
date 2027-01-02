/**
 * What an agent says, as blocks of Slack (CHN-3). Slack reads the Markdown of an answer itself, with its headings, lists, tables and code, in a block
 * of the type "markdown". Everything else goes in as `rich_text` or `plain_text`, in which no sign means anything: what somebody has typed is shown as
 * it was typed.
 *
 * Read on 28 December 2026: https://docs.slack.dev/reference/block-kit/blocks, .../blocks/markdown-block, on 1 January 2027 .../blocks/data-visualization-block, and
 * https://docs.slack.dev/messaging/formatting-message-text
 */
import { createHash } from 'node:crypto'
import { forSlack } from '@nexgile/agent-connectors/messages'
import { fieldId } from '../calls.ts'
import type { AskCard, Button, CardField, HomePage, Message } from '../channel.ts'
import { type Chart, drawable } from '../chart.ts'
import { addressIn, elsewhere, markdownLinks, namedIn, plainText } from '../markdown.ts'
import { say } from '../words.ts'

export type Block = { type: string; block_id?: string } & Record<string, unknown>
type Piece = { type: 'text'; text: string; style?: object } | { type: 'link'; url: string; text: string }

/** "The cumulative limit for all markdown blocks in a single payload is 12,000 characters." What Slack makes of them is read on a phone. */
export const MOST_OF_A_PART = 8000
/** An update takes no longer text. It is what stands in the notice about a new message, and what is shown when Slack does not take the blocks. */
const MOST_OF_WORDS = 3900
const MOST_BUTTONS = 25
const LONGEST_LABEL = 75
const LONGEST_NAME = 150
/** A home page has at most 100 blocks. */
const MOST_AGENTS = 30
const MOST_WAITING = 10
/** Of each list of a bot that works on tasks. */
const MOST_LISTED = 10

/** A text that no program reads for a sign: neither a person nor a whole channel is called by it. */
export const escaped = forSlack
/** `<!channel>` and `<@U123>` call people. Nothing says that they do not in a Markdown block, so a sign without a width stands in them. */
const CALLS = /<(?=!(?:channel|here|everyone|subteam\^|date\^)|@[UW][A-Z0-9]|#[CG][A-Z0-9])/g
/** Never in the middle of a letter. Slack does not say what it counts, so it is the larger one of the two ways. */
const shortened = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '')}…`)

/** The Markdown of an agent, for Slack. A link that shows another address than the one it opens says where it leads, and one that nobody can open is a text. */
export function markdownOf(text: string): string {
  let whole = text
  for (const { raw, href, words } of markdownLinks(text)) {
    const link = addressIn(href)
    const host = link === null ? null : elsewhere(words, link)
    if (link === null) whole = whole.replaceAll(raw, () => words)
    else if (host !== null) whole = whole.replaceAll(raw, () => `${raw} (${host})`)
  }
  return rewritten(whole).replace(CALLS, '<\u2060')
}
/**
 * Slack names the signs before which a stroke means nothing, and says nothing of HTML (https://docs.slack.dev/reference/block-kit/blocks/markdown-block, read on
 * 2 January 2027). Whatever it does not name is written so that it is right in both cases. Code stays as it is.
 */
const WRITTEN = /(`{3,}|~{3,})[^]*?(?:\n[ >]*\1|(?![^]))|(`+)(?!`)[^]*?(?<!`)\2(?!`)|(?<!\\~)\\([<>$^:=\n]|~(?!\\~))|\\[^]|<u>([^<]*)<\/u>|[ \t]*<br\s*\/?>[ \t]*|^((?:> ?|[ \t])*)___$/gim
const rewritten = (text: string): string => text.replace(WRITTEN, (all, fence, code, sign: string | undefined, underlined: string | undefined, before: string | undefined, at: number) => {
  if (fence !== undefined || code !== undefined) return all
  if (sign !== undefined) return sign
  if (underlined !== undefined) return underlined
  if (before !== undefined) return `${before}---`
  if (all.startsWith('\\')) return all
  // a cell has one line
  const line = text.slice(text.lastIndexOf('\n', at) + 1, at)
  return /^[ >]*\|/.test(line) ? (/^\s*•/.test(text.slice(at + all.length)) ? ' ' : ' · ') : '\n'
})

const rich = (pieces: readonly Piece[], id?: string): Block => ({ type: 'rich_text', ...(id !== undefined && { block_id: id }), elements: [{ type: 'rich_text_section', elements: pieces }] })
const words = (text: string, style?: object): Piece => ({ type: 'text', text, ...(style && { style }) })
/** In small letters. */
const small = (text: string, id?: string): Block => ({ type: 'context', ...(id !== undefined && { block_id: id }), elements: [{ type: 'plain_text', text: shortened(text, 2000), emoji: false }] })
const heading = (text: string): Block => ({ type: 'header', text: { type: 'plain_text', text: shortened(text, LONGEST_NAME), emoji: false } })

/** `1 Invoice inv-1001 · 2 Refund rules, page 3`. A text that names none of them rests on all of them. */
function listed(text: string, sources: NonNullable<Message['sources']>): Piece[] {
  const named = namedIn(text, sources)
  return (named.length > 0 ? named : sources.map((_, i) => i + 1)).flatMap((number, i) => {
    const { title, link } = sources[number - 1]!
    const url = addressIn(link ?? '')
    return [words(`${i > 0 ? '  ·  ' : ''}${number} `), url === null ? words(title || '…') : { type: 'link' as const, url, text: title || url }]
  })
}

const buttonsOf = (buttons: readonly Button[], id?: string): Block[] => buttons.length === 0 ? [] : [{
  type: 'actions', ...(id !== undefined && { block_id: id }),
  elements: buttons.slice(0, MOST_BUTTONS).map((button, i) => ({ type: 'button', action_id: `${'link' in button ? 'open' : 'choose'}:${i}`, text: { type: 'plain_text', text: shortened(button.label, LONGEST_LABEL), emoji: false }, ...('link' in button ? { url: button.link } : { value: button.choice }), ...(button.isMain && { style: 'primary' }) })),
}]

/** Slack takes no option without a name, and none that is longer. */
const LONGEST_OPTION = 75
/** `checkboxes` shows ten of them, and a list to choose from a hundred. */
const MOST_BOXES = 10

function elementOf(field: CardField): object {
  const { name, value = '' } = field
  const id = { action_id: fieldId(name) }
  switch (field.kind) {
    case 'text': return { type: 'plain_text_input', ...id, max_length: Math.min(field.longest, 3000), ...(field.isLong && { multiline: true }), ...(value !== '' && { initial_value: value }) }
    case 'date': return { type: 'datepicker', ...id, ...(value !== '' && { initial_date: value }) }
    case 'time': return { type: 'timepicker', ...id, ...(value !== '' && { initial_time: value }) }
    default: {
      const options = field.options.map((option) => ({ text: { type: 'plain_text', text: shortened(option.label, LONGEST_OPTION) || '…', emoji: false }, value: option.value }))
      const chosen = new Set(value.split(','))
      const first = options.filter((option) => chosen.has(option.value))
      if (field.kind === 'choice') return { type: 'static_select', ...id, options, ...(first[0] && { initial_option: first[0] }) }
      return { type: options.length <= MOST_BOXES ? 'checkboxes' : 'multi_static_select', ...id, options, ...(first.length > 0 && { initial_options: first }) }
    }
  }
}

/** "If a message or view is updated, use a new block_id": otherwise what somebody has typed before stands in it, and not what is given here. */
function inputOf(field: CardField, salt: string): Block {
  const digest = createHash('sha256').update(JSON.stringify([field, salt])).digest('hex').slice(0, 12)
  return { type: 'input', block_id: `${fieldId(field.name)}:${digest}`, label: { type: 'plain_text', text: field.label, emoji: false }, ...(field.hint !== undefined && { hint: { type: 'plain_text', text: field.hint, emoji: false } }), optional: !field.isRequired, element: elementOf(field) }
}

function askBlocks({ title, asked, text, rows, notes, problem, fields }: AskCard, buttons: readonly Button[], id: string): Block[] {
  return [
    title.length <= LONGEST_NAME ? heading(title) : rich([words(title, { bold: true })]),
    ...(asked === null ? [] : [small(asked)]),
    ...(text === undefined ? [] : [rich([words(text)])]),
    // the message is found again by this one, also when it says nothing
    rich(rows.length === 0 ? [words(' ')] : rows.flatMap(({ name, value }, i) => [words(`${i > 0 ? '\n' : ''}${name}: `, { bold: true }), words(value || '…')]), id),
    ...(notes.length === 0 ? [] : [small(notes.join(' · '))]),
    ...(problem === undefined ? [] : [{ type: 'rich_text', elements: [{ type: 'rich_text_quote', elements: [words(problem, { bold: true })] }] }]),
    ...fields.map((field) => inputOf(field, problem ?? '')),
    ...buttonsOf(buttons),
  ]
}

/** Slack draws it. Every point names one of the categories, and each series has one for all of them. */
function chartOf(chart: Chart): Block[] {
  const drawn = drawable(chart)
  if (!drawn) return []
  const { title, isLine, labels, series } = drawn
  return [{
    type: 'data_visualization', title,
    chart: { type: isLine ? 'line' : 'bar', series: series.map(({ name, values }) => ({ name, data: labels.map((label, i) => ({ label, value: values[i]! })) })), axis_config: { categories: [...labels] } },
  }]
}

/** `id`: a block has it, so that the message can be found again. A Markdown block keeps none. */
export function blocksOf({ text, agent, sources = [], buttons = [], card, chart }: Message, id: string): Block[] {
  if (card) return askBlocks(card, buttons, id)
  if (agent === undefined) return [rich([words(plainText(text) || '…')], id), ...buttonsOf(buttons)]
  const rests = listed(text, sources)
  return [...(text.trim() === '' ? [] : [{ type: 'markdown', text: markdownOf(text) }]), ...(chart ? chartOf(chart) : []), ...(rests.length > 0 ? [rich(rests)] : []), small(agent, id), ...buttonsOf(buttons)]
}

/** For the notice about the message, and for when Slack does not take the blocks: then the addresses of the buttons stand in it too. */
export function wordsOf({ text, agent, buttons = [] }: Message, { isAll = false } = {}): string {
  const links = isAll ? buttons.flatMap((button) => ('link' in button ? [`${button.label}: ${button.link}`] : [])) : []
  const all = escaped([plainText(text) || agent || '…', ...links].join('\n\n'))
  // never in the middle of a letter, or of "&amp;"
  return all.length <= MOST_OF_WORDS ? all : `${all.slice(0, MOST_OF_WORDS).replace(/(?:&[a-z]*|[\uD800-\uDBFF])$/, '')}…`
}

export function homeOf({ language, text, agents, waiting, lists = [], buttons }: HomePage): Block[] {
  const more = agents.length - MOST_AGENTS
  const said = (word: Parameters<typeof say>[1], values?: Record<string, string>): string => plainText(say(language, word, values))
  return [
    rich([words(plainText(text))]),
    ...buttonsOf(buttons),
    ...(waiting === null ? [] : [
      heading(said('home_waiting')),
      ...(waiting.entries.length === 0 ? [rich([words(said('home_nothing_waits'))])] : waiting.entries.slice(0, MOST_WAITING).map(({ title, until, link }) => rich([{ type: 'link', url: link, text: shortened(title, 300) }, words(`\n${said('home_until', { at: until })}`)]))),
      ...(waiting.more > 0 ? [small(said('home_more', { count: String(waiting.more) }))] : []),
      ...buttonsOf([{ label: said('home_inbox'), link: waiting.link }]),
    ]),
    ...lists.flatMap(({ title, nothing, entries, more: others }) => [
      heading(title),
      ...(entries.length === 0 && nothing !== undefined ? [rich([words(nothing)])] : []),
      ...entries.slice(0, MOST_LISTED).map((entry) => {
        const url = addressIn(entry.link)
        return rich([url === null ? words(shortened(entry.title, 300), { bold: true }) : { type: 'link', url, text: shortened(entry.title, 300) || url }, words(`\n${shortened(entry.text, 500)}`)])
      }),
      ...(others > 0 ? [small(said('home_more', { count: String(others) }))] : []),
    ]),
    ...(agents.length === 0 ? [] : [
      heading(said('home_agents')),
      ...agents.slice(0, MOST_AGENTS).map(({ title, description }) => rich([words(title, { bold: true }), ...(description ? [words(`\n${shortened(description, 500)}`)] : [])])),
      ...(more > 0 ? [small(said('home_more', { count: String(more) }))] : []),
    ]),
  ]
}
