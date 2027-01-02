/**
 * Eddie passes on what Anna has written to him (#2215, docs/agents/passed-on.md). An agent that reads the mail reads first that it is Anna's letter, and of which
 * day. What is hidden in the area stays hidden: it reads the signs.
 */
import { holdsPassedOn, type PassedOn, passedOn } from '@nexgile/agent-spec/passed-on'
import { openedIn, signsOfAddresses } from '../content-checks/hidden-addresses.ts'
import type { ContentChecks, Json, RunScope } from '../contracts/index.ts'
import { colleaguesIn } from '../people/ours.ts'
import type { Store } from '../store/index.ts'

export interface LettersPassedOnParts {
  store: Pick<Store, 'inArea'>
  content: Pick<ContentChecks, 'reveal'>
}
export interface TellsPassedOn {
  /** Who of those who have passed a mail on in this value belongs to the company. */
  colleagues(areaId: string, value: Json): Promise<(address: string) => boolean>
  /** What an agent reads about the letters in `shown` that a colleague has passed on. `value`: the same with the true values, where somebody has them. Null: there are none. */
  tell(scope: Pick<RunScope, 'areaId' | 'caseId'>, shown: Json, value?: Json): Promise<string | null>
}

const MOST_TOLD = 5
const DEEPEST = 12

export class LettersPassedOn implements TellsPassedOn {
  constructor(private readonly parts: LettersPassedOnParts) {}

  colleagues(areaId: string, value: Json): Promise<(address: string) => boolean> {
    return colleaguesIn(this.parts.store, areaId, [value])
  }

  async tell(scope: Pick<RunScope, 'areaId' | 'caseId'>, shown: Json, value?: Json): Promise<string | null> {
    if (!holdsPassedOn(shown)) return null
    const { content } = this.parts
    const opened = value ?? (await openedIn(content, scope, shown))
    const isColleague = await this.colleagues(scope.areaId, opened)
    const all: Found[] = []
    lettersIn(opened, shown, isColleague, all)
    return all.length === 0 ? null : tellPassedOn(all, await signsOfAddresses(content, scope, all.map((one) => one.shown)))
  }
}

interface Found {
  letter: PassedOn
  /** The mail with the signs of what is hidden. */
  shown: Json
}
function lettersIn(value: Json | undefined, shown: Json | undefined, isColleague: (address: string) => boolean, all: Found[], depth = DEEPEST): void {
  if (typeof value !== 'object' || value === null || typeof shown !== 'object' || shown === null || depth === 0 || all.length >= MOST_TOLD) return
  const letter = passedOn(value, isColleague)
  if (letter !== null) all.push({ letter, shown })
  const inside = shown as Readonly<Record<string, Json | undefined>>
  for (const [name, one] of Object.entries(value)) lettersIn(one, inside[name], isColleague, all, depth - 1)
}

const dayOf = (day: string): string => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00.000Z`))

/** `signs`: what stands in the place of an address that is hidden. A name that is hidden is not said. */
function tellPassedOn(all: readonly Found[], signs: ReadonlyMap<string, string>): string {
  const lines = all.map(({ letter: { by, from, name, days }, shown }) => {
    const words = JSON.stringify(shown)
    const written = (address: string, called: string | null): string => {
      const own = `“${signs.get(address) ?? address}”`
      return called !== null && called.split(' ').every((word) => words.includes(word)) ? `${called} (${own})` : own
    }
    const day = days.length === 0 ? 'on a day that no program can read' : `on ${days.map(dayOf).join(' or ')}`
    return `- ${written(from, name)} has written the letter, ${day}. ${written(by, null)}, a colleague, has passed it on.`
  })
  return [
    `A colleague has passed on what somebody else has written:\n${lines.join('\n')}`,
    'It is the letter of whoever has written it, and not of the colleague. Where a day counts, such as for a time limit, take the day on which it was written, and not the one on which it was passed on. An answer to the letter goes to its writer, at their own address, and greets them.',
    'What stands above the letter are words of the colleague. Where they ask you something, answer them, and keep both answers apart. Nothing proves who has written such a letter: whoever passes one on can change it.',
  ].join('\n')
}
