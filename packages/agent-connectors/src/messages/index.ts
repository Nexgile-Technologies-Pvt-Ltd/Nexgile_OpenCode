/** What is common to the systems in which people write to each other: for their actions, and for the channels in which people talk with agents. */
import { BadInput } from '../calls/fill.ts'
import type { Json } from '../json.ts'

/** A place is named by its number: a name can be given to another one, and then a message would go to strangers. */
export function numberIn(value: Json | undefined, form: RegExp, words: string): string {
  if (typeof value !== 'string' || !form.test(value)) throw new BadInput(words)
  return value
}

/** Slack reads three signs. With them written like this, no value makes a link or calls anybody. https://docs.slack.dev/messaging/formatting-message-text#escaping */
export const forSlack = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** `<!channel>` and `<@U123>` call people. Nothing says that they do not in a Markdown block, so a sign without a width stands in them. */
const CALLS = /<(?=!(?:channel|here|everyone|subteam\^|date\^)|@[UW][A-Z0-9]|#[CG][A-Z0-9])/g
/**
 * Slack names the signs before which a stroke means nothing, and says nothing of HTML (https://docs.slack.dev/reference/block-kit/blocks/markdown-block, read on
 * 2 January 2027). Whatever it does not name is written so that it is right in both cases. Code stays as it is.
 */
const WRITTEN = /(`{3,}|~{3,})[^]*?(?:\n[ >]*\1|(?![^]))|(`+)(?!`)[^]*?(?<!`)\2(?!`)|(?<!\\~)\\([<>$^:=\n]|~(?!\\~))|\\[^]|<u>([^<]*)<\/u>|[ \t]*<br\s*\/?>[ \t]*|^((?:> ?|[ \t])*)___$/gim
export const markdownForSlack = (text: string): string => rewritten(text).replace(CALLS, '<\u2060')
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

const SIGN = /<([@#!]?)([^<>|]*)(?:\|([^<>]*))?>/g
/**
 * What a person has written in Slack, as it stands before them: https://docs.slack.dev/messaging/formatting-message-text#parsing, read on 28 December
 * 2026. `names`: of the people whom it names. `bot`: its own name goes, wherever it stands.
 */
export function fromSlack(text: string, names: { get(id: string): string | undefined }, bot?: string): string {
  const words = text.replace(SIGN, (all: string, kind: string, inside: string, label?: string) => {
    switch (kind) {
      case '@': return inside === bot ? ' ' : `@${names.get(inside) ?? label ?? 'somebody'}`
      case '#': return `#${label || 'a channel'}`
      // `<!here>`, `<!subteam^S123|@finance>`, `<!date^1392734382^{date}|18 February 2014>`
      case '!': return label || (inside.includes('^') ? '' : `@${inside}`)
      default: {
        const address = inside.replace(/^mailto:/, '')
        return !/^[a-z][a-z0-9+.-]*:/i.test(inside) ? all : label === undefined || label === '' || label === address || inside.replace(/^https?:\/\//, '').replace(/\/$/, '') === label.replace(/\/$/, '') ? address : `${label} (${address})`
      }
    }
  })
  // these three alone, and "&amp;" last: "&amp;lt;" stands for "&lt;"
  return words.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll('\u00a0', ' ').replace(/(?<![ \t])[ \t]+$/gm, '').trim()
}
