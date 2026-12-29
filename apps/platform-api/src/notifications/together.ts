/**
 * For a change of many things at once (a bulk edit): what is sent through `notifier` waits for `send`, which tells each person
 * of the same news once. The notice names the first thing, and says how many more there are (`more`). Forty items given to
 * somebody in one go are one line in their inbox and one email, not forty.
 *
 * `which`: the fields of the payload that say which thing it is. Everything else in it is the news: two people who got something,
 * or one who got some and lost others, hear of each by itself.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from './producers.ts'

type Sent = Parameters<SpecsNotifier['notify']>[1]

export function tellTogether(real: SpecsNotifier, which: readonly string[]): { notifier: SpecsNotifier; send(tx: OrgTx): Promise<void> } {
  const kept: Sent[] = []
  const newsOf = (payload: object) => Object.fromEntries(Object.entries(payload).filter(([field]) => !which.includes(field)))
  return {
    notifier: {
      async notify(_tx, input) {
        kept.push(input as Sent)
        return { created: 0, queuedEmails: 0 }
      },
    },
    async send(tx) {
      const single = kept.splice(0).flatMap((input) => (input.recipients as string[]).map((to) => ({ to, input })))
      for (const [first, ...others] of Map.groupBy(single, ({ to, input }) => JSON.stringify([to, input.type, newsOf(input.payload)])).values()) {
        const { to, input } = first!
        const several = others.length === 0 ? {} : { payload: { ...input.payload, more: others.length }, dedupeKey: `${input.dedupeKey}:${others.length}` }
        await real.notify(tx, { ...input, ...several, recipients: [to] } as Sent)
      }
    },
  }
}
