/**
 * SRC-13 (#916): what somebody wrote in Slack as Markdown. Slack keeps a message in its own form, "mrkdwn"
 * (https://docs.slack.dev/messaging/formatting-message-text): `*bold*`, `_italic_`, `~struck~`, `<https://…|words>`,
 * `<@U…>` for a person, `<#C…|name>` for a channel, `<!here>`, and `&amp;`, `&lt;`, `&gt;` for the three signs that it uses itself.
 */
import type { MessagePart, ThreadPerson } from '../render.ts'

const TAG = /<([^<>\n]+)>/g
const CODE = /```[\s\S]*?```|`[^`\n]+`/g

const unescaped = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
/** Words as they are, also when they hold what means something in Markdown or HTML. */
const literal = (text: string) => unescaped(text).replace(/[\\[\]<*_`]/g, '\\$&')

/** `*bold*` and `~struck~` with one sign become two; a sign inside a word stays what it is. */
const marked = (text: string) =>
  text
    .replace(/(^|[\s([{"'>_~*])\*(?!\s)([^*\n]*[^*\s])\*(?=$|[\s)\]}"'.,;:!?_~*])/gm, '$1**$2**')
    .replace(/(^|[\s([{"'>_*])~(?!\s)([^~\n]*[^~\s])~(?=$|[\s)\]}"'.,;:!?_*])/gm, '$1~~$2~~')
    .replace(/^([ \t]*)[•◦▪]\s+/gm, (_, indent: string) => `${indent.replace(/\t/g, '    ')}- `)
    .replace(/^(?:&gt;)+/gm, (quoted) => `${'>'.repeat(quoted.length / 4)} `)
    .replace(/&lt;/g, '\\<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** `<…>`: a link, or somebody. */
function tagged(inside: string, personOf: (id: string) => ThreadPerson): MessagePart {
  const bar = inside.indexOf('|')
  const [of, words] = bar === -1 ? [inside, null] : [inside.slice(0, bar), inside.slice(bar + 1)]
  if (/^@[UWB][A-Z0-9]+$/.test(of)) return { mention: personOf(of.slice(1)) }
  // a private channel comes without its name
  if (of.startsWith('#')) return words ? `#${literal(words)}` : 'a channel'
  if (of.startsWith('!')) {
    if (of.startsWith('!date^')) return literal(words ?? '')
    const group = of.startsWith('!subteam^')
    return words ? literal(group || !words.startsWith('@') ? words : `@${words.slice(1)}`) : group ? '@a group' : `@${literal(of.slice(1))}`
  }
  const address = unescaped(of)
  if (!/^(?:https?:\/\/|mailto:)[^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*$/i.test(address)) return literal(words ?? of)
  if (/^mailto:/i.test(address)) return literal(words ?? address.slice(7))
  return words === null || unescaped(words) === address ? `<${address}>` : `[${literal(words)}](${address})`
}

/** The parts between the pieces of code, and in them the ones between the tags. */
export function slackParts(text: string, personOf: (id: string) => ThreadPerson): MessagePart[] {
  const out: MessagePart[] = []
  const say = (part: MessagePart) => {
    const last = out.at(-1)
    if (typeof part === 'string' && typeof last === 'string') out[out.length - 1] = last + part
    else if (part !== '') out.push(part)
  }
  /** Signs around a link or a name hold it together: `*<@U1> decides*`. The tags stand aside while the signs are read. */
  const written = (piece: string) => {
    const tags: string[] = []
    const held = piece.replace(TAG, (_, inside: string) => `\uE000${tags.push(inside) - 1}\uE001`)
    for (const [i, part] of marked(held).split(/\uE000(\d+)\uE001/).entries()) say(i % 2 === 0 ? part : tagged(tags[Number(part)]!, personOf))
  }
  const plain = text.replace(/[\uE000\uE001]/g, '')
  let at = 0
  for (const code of plain.matchAll(CODE)) {
    written(plain.slice(at, code.index))
    at = code.index + code[0].length
    const block = code[0].startsWith('```')
    const inside = code[0].slice(block ? 3 : 1, block ? -3 : -1).replace(TAG, (_, tag: string) => tag.slice(tag.indexOf('|') + 1))
    say(block ? `\n\`\`\`\n${unescaped(inside).replace(/^\n|\n$/g, '')}\n\`\`\`\n` : `\`${unescaped(inside)}\``)
  }
  written(plain.slice(at))
  return out
}

/** The ids of the people a message mentions. */
export const mentionedIn = (text: string): string[] => [...text.matchAll(/<@([UWB][A-Z0-9]+)(?:\|[^>\n]*)?>/g)].map((m) => m[1]!)
