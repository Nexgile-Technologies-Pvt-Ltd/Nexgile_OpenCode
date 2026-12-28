/**
 * What an agent says, as blocks of Slack (CHN-3). Slack reads the Markdown of an answer itself, with its headings, lists, tables and code, in a block
 * of the type "markdown". Everything else goes in as `rich_text` or `plain_text`, in which no sign means anything: what somebody has typed is shown as
 * it was typed.
 *
 * Read on 28 December 2026: https://docs.slack.dev/reference/block-kit/blocks, .../blocks/markdown-block and
 * https://docs.slack.dev/messaging/formatting-message-text
 */
import type { Button, HomePage, Message } from '../channel.ts'
import { addressIn, elsewhere, markdownLinks, namedIn, plainText } from '../markdown.ts'
import { say, type Words } from '../words.ts'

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

/** A text that no program reads for a sign: neither a person nor a whole channel is called by it. */
export const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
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
  return whole.replace(CALLS, '<\u2060')
}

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
  elements: buttons.slice(0, MOST_BUTTONS).map((button, i) => ({ type: 'button', action_id: `${'link' in button ? 'open' : 'choose'}:${i}`, text: { type: 'plain_text', text: shortened(button.label, LONGEST_LABEL), emoji: false }, ...('link' in button ? { url: button.link } : { value: button.choice }) })),
}]

/** `id`: a block has it, so that the message can be found again. A Markdown block keeps none. */
export function blocksOf({ text, agent, sources = [], buttons = [] }: Message, id: string): Block[] {
  if (agent === undefined) return [rich([words(plainText(text) || '…')], id), ...buttonsOf(buttons)]
  const rests = listed(text, sources)
  return [...(text.trim() === '' ? [] : [{ type: 'markdown', text: markdownOf(text) }]), ...(rests.length > 0 ? [rich(rests)] : []), small(agent, id), ...buttonsOf(buttons)]
}

/** For the notice about the message, and for when Slack does not take the blocks: then the addresses of the buttons stand in it too. */
export function wordsOf({ text, agent, buttons = [] }: Message, { isAll = false } = {}): string {
  const links = isAll ? buttons.flatMap((button) => ('link' in button ? [`${button.label}: ${button.link}`] : [])) : []
  const all = escaped([plainText(text) || agent || '…', ...links].join('\n\n'))
  // never in the middle of a letter, or of "&amp;"
  return all.length <= MOST_OF_WORDS ? all : `${all.slice(0, MOST_OF_WORDS).replace(/(?:&[a-z]*|[\uD800-\uDBFF])$/, '')}…`
}

export function homeOf({ language, text, agents, waiting, buttons }: HomePage): Block[] {
  const more = agents.length - MOST_AGENTS
  const said = (word: keyof Words, values?: Record<string, string>): string => plainText(say(language, word, values))
  return [
    rich([words(plainText(text))]),
    ...buttonsOf(buttons),
    ...(waiting === null ? [] : [
      heading(said('home_waiting')),
      ...(waiting.entries.length === 0 ? [rich([words(said('home_nothing_waits'))])] : waiting.entries.slice(0, MOST_WAITING).map(({ title, until, link }) => rich([{ type: 'link', url: link, text: shortened(title, 300) }, words(`\n${said('home_until', { at: until })}`)]))),
      ...(waiting.more > 0 ? [small(said('home_more', { count: String(waiting.more) }))] : []),
      ...buttonsOf([{ label: said('home_inbox'), link: waiting.link }]),
    ]),
    ...(agents.length === 0 ? [] : [
      heading(said('home_agents')),
      ...agents.slice(0, MOST_AGENTS).map(({ title, description }) => rich([words(title, { bold: true }), ...(description ? [words(`\n${shortened(description, 500)}`)] : [])])),
      ...(more > 0 ? [small(said('home_more', { count: String(more) }))] : []),
    ]),
  ]
}
