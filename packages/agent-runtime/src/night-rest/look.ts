/**
 * Not at night (`nightRest`, docs/agents/night-rest.md): whether an action that makes a telephone ring may go out now, and if not, from when on. The gateway
 * asks right before it is done, after everybody has said yes, and so the rule of this very moment counts.
 */
import { partyOf } from '@nexgile/agent-spec/mail-addresses'
import { type Json, type JsonObject, letOutKey, type RunScope } from '../contracts/index.ts'
import { getRunEvent, listHeardSince, type Store, whoIsOurs } from '../store/index.ts'
import { formsOf } from '../said-no/marks.ts'
import { placeOfPhone } from './places.ts'
import { type ActionNames, reachedBy, writersIn } from './reaches.ts'
import { holidaysOf, isNamedIn, type NightRest, notNowThere, type NotNowThere, type Place } from './rule.ts'

/** So long after somebody has written they still sit there with the telephone in their hand, and the answer goes out at once. */
export const JUST_WROTE_MS = 30 * 60_000

/** What holds in the area now. `holidays`: the place whose public holidays are free for its own people. */
export interface NightRestOfArea { said: NightRest; timeZone: string; holidays?: string | undefined }

/** An action that somebody wants to do. */
export interface ReachingAction {
  package: string
  action: ActionNames
  /** With the true values. */
  input: JsonObject
}
export interface HeldForMorning extends NotNowThere {
  /** Whom it reaches: a telephone, or only a mailbox. */
  what: 'phone' | 'email'
  /** From when until when something may go out there, as the area has said it. */
  hours: string
}

export interface NightRestsParts {
  store: Store
  /** It is read each time, so a change holds for the next question. */
  of(areaId: string): NightRestOfArea
  /** The values of a case with what the area hides in them put back. Null: they are not here any more. */
  reveal(scope: Pick<RunScope, 'areaId' | 'caseId'>, value: Json): Promise<Json | null>
}

export class NightRests {
  constructor(private readonly parts: NightRestsParts) {}

  isOn(areaId: string): boolean {
    return this.parts.of(areaId).said.hours !== undefined
  }

  /** Null: it may go out now. Without `scope` nobody looks who has just written: for a page that shows what the rule would say. */
  async look(areaId: string, scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'> | null, { package: packageName, action, input }: ReachingAction, now: Date): Promise<HeldForMorning | null> {
    const { said, ...area } = this.parts.of(areaId)
    if (said.hours === undefined || isNamedIn(said.always, packageName, action.id)) return null
    const reached = reachedBy(action, input)
    const atAnyHour = new Set((said.numbers ?? []).flatMap((number) => digitsOf(number)))
    const phones = reached.phones.filter((digits) => !atAnyHour.has(digits))
    const isNearby = reached.isNearby || (reached.phones.length === 0 && isNamedIn(said.counts, packageName, action.id))
    const rings = phones.length > 0 || isNearby
    if (!rings && !(said.emails === true && reached.emails.length > 0)) return null

    const ofArea: Place = { zones: [area.timeZone], holidays: area.holidays === undefined ? [] : [area.holidays] }
    const places = [...new Map(phones.map((digits) => {
      const place = placeOfPhone(digits)
      return [place?.country ?? '', place ? { zones: place.zones, holidays: holidaysOf(place.country, area.holidays) } : ofArea] as const
    })).values()]
    const held = notNowThere(said, isNearby || !rings ? [...places, ofArea] : places, now)
    if (held === null) return null
    if (!rings) return (await this.areAllOurs(areaId, reached.emails)) ? null : { ...held, hours: said.hours, what: 'email' }
    if (scope !== null && (await this.hasJustWritten(scope, reached.asWritten, now))) return null
    return { ...held, hours: said.hours, what: 'phone' }
  }

  /** Somebody who looks after the runs said that this one cannot wait (`MorningWaits.letOut`). */
  async isLetOut({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>, requestKey: string): Promise<boolean> {
    return (await this.parts.store.inArea(areaId, (tx) => getRunEvent(tx, runId, letOutKey(requestKey)), 'night_rest.is_let_out')) !== null
  }

  /** People of the company itself: an email at night wakes none of them. */
  private async areAllOurs(areaId: string, addresses: readonly string[]): Promise<boolean> {
    const ours = new Set((await this.parts.store.inArea(areaId, (tx) => whoIsOurs(tx, addresses), 'night_rest.ours')).map(partyOf))
    return addresses.every((address) => ours.has(partyOf(address)))
  }

  /** All of those whom it reaches have written a moment ago, and wait for an answer. */
  private async hasJustWritten(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>, asWritten: readonly string[], now: Date): Promise<boolean> {
    if (asWritten.length === 0) return false
    const { store } = this.parts
    const heard = await store.inArea(scope.areaId, (tx) => listHeardSince(tx, scope.runId, new Date(now.getTime() - JUST_WROTE_MS)), 'night_rest.heard')
    const writers = new Set<string>()
    for (const kept of heard) {
      const value = await this.parts.reveal(scope, await store.load(scope.areaId, kept))
      if (value !== null) for (const one of writersIn(value)) writers.add(one)
    }
    return asWritten.every((one) => writers.has(one))
  }
}

/** Of a number with its country the digits alone. */
function digitsOf(number: string): string[] {
  const forms = formsOf({ kind: 'phone', is: number })
  return Array.isArray(forms) ? forms.flatMap((form) => (form.startsWith('phone:+') ? [form.slice('phone:+'.length)] : [])) : []
}
