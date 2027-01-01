/**
 * People who came through the sign-in service of before (docs/agents/change-sign-in.md, #2215): who they are now, and what a Runtime says that finds such people
 * and was not told whether they are the same.
 */
import { addAreaEventIn } from '@nexgile/agent-runtime/record'
import { endSignInsOfOthers, type FormerService, LAST_HERE_MS, listServicesOfBefore, moveFormerPerson, type Store } from '@nexgile/agent-runtime/store'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Log } from '../log.ts'
import type { SignInSettings } from '../settings.ts'
import type { Identity } from './service.ts'

interface Base {
  store: Store
  clock: Pick<Clock, 'now'>
  log: Log
}

/** The sign-in services whose numbers for people and programs hold today: this one, and those that gave everybody the same one. */
export const sameNumbers = ({ issuer, formerly }: Pick<SignInSettings, 'issuer' | 'formerly'>): string[] => [issuer, ...(formerly ?? []).flatMap((one) => (one.people === 'number' ? [one.issuer] : []))]

/** Somebody signs in. When they were here through the service of before and never through this one, they are the person of before from now on. */
export async function findFormerPerson({ store, clock, log }: Base, { issuer, formerly }: Pick<SignInSettings, 'issuer' | 'formerly'>, person: Identity): Promise<void> {
  const services: readonly FormerService[] = formerly ?? []
  const directoryId = person.directoryId ?? null
  if (services.length === 0 && directoryId === null) return
  const found = await store.asAdministrator(async (tx) => {
    const one = await moveFormerPerson(tx, { issuer, subject: person.subject, email: person.email, directoryId }, services, clock.now())
    // in the order of the areas, which the store gives
    if (one?.kind === 'moved') for (const area of one.areas) await addAreaEventIn(tx, area, clock, { type: 'person.moved', v: 1, actor: { kind: 'system' }, details: { person: one.person, by: one.by, from: one.from, to: issuer } })
    return one
  }, 'sign_in.former')
  if (found?.kind === 'moved') log.info('person_moved', { person: found.person, by: found.by, from: found.from })
  // no address: whoever looks for the reason finds these people in the Console by their ids
  if (found?.kind === 'not') log.warn('person_not_moved', { reason: found.why, from: found.from, people: found.people.join(', ') })
}

/** Nobody can ask the service of before any more who somebody is, so its sessions end. */
export async function endSessionsOfBefore({ store, clock, log }: Base, issuer: string): Promise<void> {
  const sessions = await store.asAdministrator((tx) => endSignInsOfOthers(tx, issuer, clock.now()), 'sign_in.others')
  if (sessions > 0) log.info('sessions_of_before_ended', { sessions })
}

/**
 * Why a program must not start with this sign-in service: the people of the Runtime came through another one, nobody has come through this one yet, and nobody
 * has said whether they are the same people. What one sign-in makes of them cannot be taken back. Null: nothing stands against it.
 */
export async function whyNotThisService({ store, clock }: Pick<Base, 'store' | 'clock'>, { issuer, formerly }: Pick<SignInSettings, 'issuer' | 'formerly'>, madeUp: readonly string[]): Promise<string | null> {
  if (formerly !== null) return null
  const since = new Date(clock.now().getTime() - LAST_HERE_MS)
  const services = await store.asAdministrator((tx) => listServicesOfBefore(tx, { issuer, except: madeUp, since }), 'sign_in.before')
  if (services.length === 0) return null
  const named = services.map((one) => `${one.issuer} (${one.people} ${one.people === 1 ? 'person' : 'people'} in the last 180 days)`).join(' and ')
  return `is another sign-in service than the one through which the people of this Runtime came: ${named}. Nothing was changed. Each of them would be a new person here, without their roles, their work and what waits for them, and that cannot be taken back. Say under "signIn.formerly" how they are found again, or write "formerly: []" when they are other people (docs/agents/change-sign-in.md)`
}
