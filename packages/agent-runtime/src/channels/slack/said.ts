/** What a person has written in Slack, as it stands before them: https://docs.slack.dev/messaging/formatting-message-text#parsing, read on 28 December 2026. */

/** `<@U123>` or `<@U123|mia>` */
const PERSON = /<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g
const SIGN = /<([@#!]?)([^>|]*)(?:\|([^>]*))?>/g

/** Whom a text names, without the bot itself. */
export const namedPeople = (text: string, bot: string): string[] => [...new Set([...text.matchAll(PERSON)].map(([, id]) => id!))].filter((id) => id !== bot)

/** `names`: of the people whom it names. The bot's own name goes, wherever it stands. */
export function saidOf(text: string, bot: string, names: ReadonlyMap<string, string>): string {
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
  return words.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll('\u00a0', ' ').replace(/[ \t]+$/gm, '').trim()
}
