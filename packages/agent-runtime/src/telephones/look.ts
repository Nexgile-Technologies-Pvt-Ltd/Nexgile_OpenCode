/**
 * The telephones that an action reaches (docs/agents/telephone-numbers.md): in which country each of them is, whether one of them costs whoever calls it, and
 * what an agent has made of a number that it has read. The gateway asks before anybody is asked for a yes, so whoever decides reads the answer.
 */
import { aboutPhone, type HeldPhone, PHONES_CHECK, phonesWords, ReadPhones, wholePhone } from '@nexgile/agent-spec/telephones'
import type { CheckFinding, Json, JsonObject, PhoneReached, RunScope, UnreadAddress } from '../contracts/index.ts'
import type { SaidAmounts } from '../gateway/said-amounts.ts'
import { type ActionNames, reachedBy, sendsText } from '../night-rest/reaches.ts'
import { formsOf } from '../said-no/marks.ts'
import { homeOf, type TelephonesOfArea } from './rule.ts'

export interface TelephonesParts {
  /** It is read each time, so a change holds for the next action. */
  of(areaId: string): TelephonesOfArea
}
export interface PhonesOfAction {
  /** Every telephone that it reaches, by the field in which the number stands. */
  reached: PhoneReached[]
  /** Their numbers as they really are, by the same fields. */
  written: ReadonlyMap<string, string>
  /** Of those that are odd what an agent hears: `unread` of the request where a telephone is meant, and a landline that gets a text. */
  odd: UnreadAddress[]
  /** A person decides about them. */
  asks: CheckFinding[]
  /** In words why it does not go out at all. */
  refused: string | null
}

export class Telephones {
  constructor(private readonly parts: TelephonesParts) {}

  /** Where a number is at home that says no country. `isSaid`: an administrator has said it. */
  homeOf(areaId: string): { country: string; isSaid: boolean } | null {
    return homeOf(this.parts.of(areaId))
  }

  /** Null: it reaches no telephone. `shown`: the input with the signs for hidden values, which an agent knows. `isOfAgent`: an agent has written the input. `unread`: what it has read nowhere. */
  look(areaId: string, action: ActionNames, input: JsonObject, { shown, isOfAgent, unread }: { shown: JsonObject; isOfAgent: boolean; unread: readonly UnreadAddress[] }): PhonesOfAction | null {
    const { at } = reachedBy(action, input)
    if (at.length === 0) return null
    const area = this.parts.of(areaId)
    const { said } = area
    const home = homeOf(area)?.country ?? null
    const byText = sendsText(action)
    const free = new Set((said.numbers ?? []).flatMap(digitsOf))
    const all = at.map(({ path, written }) => {
      const digits = wholePhone(written, home)
      return { path, written, digits, isHome: !saysCountry(written, digits), ...(digits === null ? { country: null, kind: null } : (aboutPhone(digits) ?? { country: null, kind: null })) }
    })
    const held = all.filter(({ digits }) => digits === null || !free.has(digits))
    const costly = held.filter(({ kind }) => kind === 'costly' || kind === 'satellite')
    const reaches = said.countries === undefined ? null : new Set([...said.countries, ...(said.home === undefined ? [] : [said.home])])
    const beyond = reaches === null ? [] : held.filter((one) => !costly.includes(one) && (one.country === null || !reaches.has(one.country)))

    const says = ([['costly', costly, said.costly ?? 'ask'], ['beyond', beyond, said.beyond ?? 'ask']] as const).filter(([, phones]) => phones.length > 0)
    const refused = says.find(([, , what]) => what === 'refuse')
    return {
      written: new Map(all.map(({ path, written }) => [path, written])),
      reached: all.map(({ path, country, kind, isHome }) => ({ path, country, kind, ...(isHome && { isHome: true as const }) })),
      odd: [
        ...unread.filter(({ phone, path }) => phone !== undefined && at.some((one) => one.path === path)),
        // whoever sends a text to a telephone at the wall hears nothing of it, and neither does anybody there
        ...(isOfAgent && byText ? all.filter(({ kind, path }) => kind === 'landline' && !unread.some((one) => one.path === path)).map(({ path, written, country }) => ({ path, address: valueAt(shown, path) ?? written, near: [], phone: { is: 'landline' as const, country } })) : []),
      ],
      asks: says.map(([rule, phones]) => ({ check: PHONES_CHECK, says: 'ask', reason: phonesWords(rule, 'ask', phones.map(({ country }) => country)) })),
      refused: refused ? phonesWords(refused[0], 'refuse', refused[1].map(({ country }) => country)) : null,
    }
  }
}

function valueAt(input: Json, path: string): string | null {
  let value: Json | undefined = input
  for (const name of path.split('/').slice(1)) value = typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as Record<string, Json>)[name] : undefined
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null
}
const saysCountry = (written: string, digits: string | null): boolean => digits !== null && written.replace(/\(0\)/, '').replace(/\D/g, '').replace(/^00/, '').startsWith(digits.slice(0, 3))
/** Of a number with its country the digits alone. */
function digitsOf(number: string): string[] {
  const forms = formsOf({ kind: 'phone', is: number })
  return Array.isArray(forms) ? forms.flatMap((form) => (form.startsWith('phone:+') ? [form.slice('phone:+'.length)] : [])) : []
}

/** Who has said the number of each telephone in the case: a system that was read, a person, or what the case began with. */
export async function phonesFrom(said: Pick<SaidAmounts, 'each'>, scope: RunScope, observationIds: readonly string[], reached: readonly PhoneReached[], written: ReadonlyMap<string, string>, { titleOf, says }: { titleOf(tool: { kind: string; id: string }): string | null; says(text: string): boolean }): Promise<PhoneReached[]> {
  const sources = (await said.each(scope, observationIds)).filter(({ by }) => by !== 'rule' && by !== 'agent').map((one) => ({ one, phones: new ReadPhones('', one.texts) }))
  return reached.map((phone) => {
    const number = written.get(phone.path)
    const found = number === undefined ? undefined : sources.find(({ phones }) => isSaid(phones.holds(number)))?.one
    if (!found) return number !== undefined && says(number.toLowerCase()) ? { ...phone, from: { by: 'package' } } : phone
    const title = found.read ? titleOf(found.read.tool) : null
    return { ...phone, from: { by: found.by === 'system' || found.by === 'person' || found.by === 'answer' ? found.by : 'others', ...(title !== null && { title }) } }
  })
}
/** With another country too: what is odd about it stands beside it. */
const isSaid = ({ is }: HeldPhone): boolean => is !== 'nowhere'
