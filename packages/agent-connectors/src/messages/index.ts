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
