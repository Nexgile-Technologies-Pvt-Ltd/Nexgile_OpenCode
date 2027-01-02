/** What an agent hears of an amount that is another one than it says (docs/agents/right-amounts.md). */
import type { WrongAmount, WrongAmountIs } from '@nexgile/agent-spec/claims'

/** What an agent hears of one amount. It has read all of it itself. */
export function toldOfAmount({ is, field, right }: { is: WrongAmountIs; field: string | null; right: string | null }): string {
  const where = field === null ? 'where you have read it' : `you have read it in the field “${field}”, and there`
  if (is === 'in_cents') return `${where} it is counted in cents${right === null ? '' : `, so it is ${right}`}`
  if (is === 'other_currency') return `${where} it has another currency${right === null ? '' : `: ${right}`}`
  return `${where} the tax is not in it${right === null ? '' : `. With the tax it is ${right}`}`
}
/** What it can do about them. */
export const howToSayIt = (all: ReadonlyArray<Pick<WrongAmount, 'is'>>): string =>
  all.some(({ is }) => is === 'without_tax') ? 'Write the amount as whoever reads it has it on their bill. Where it has to be the one without the tax, say so beside it.' : 'Write it as it is.'
/** What an agent hears before a person is asked. */
export function tellOfAmounts(all: readonly WrongAmount[]): string {
  const lines = all.map((one) => `- "${one.path.slice(1)}" says “${one.written}”: ${toldOfAmount(one)}`)
  return `An amount in this is something else than it says:\n${lines.join('\n')}\nNothing has happened. ${howToSayIt(all)} When it is right as it stands, ask for the action again with the same words: a person looks at it then before it happens.`
}
