/**
 * The test of a connection to an agent of another platform (CNX-1, #2009): its card, and a question about a task that nobody has given. It begins nothing
 * over there. A card is often open to everybody, so only this question shows whether the agent takes the account.
 */
import { type ConnectionTest, notAsked, notTested, type Said, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import { CallFailure, SIGN_IN_NEEDED } from '../failure.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/index.ts'
import { aboutSignIn, type Door, type Found, NOT_PROVEN, oldOf, orFailure, TEST_MS, testOverHttp, type Uses } from '../test-over-http.ts'
import { addressOf, cardOf, type SeenCard } from './cards.ts'
import { Line } from './line.ts'
import { type A2aSettings, A2aSettingsSchema } from './settings.ts'

/** Whoever may not come in hears one of these. */
const STAYS_OUT = new Set([SIGN_IN_NEEDED, 'not_allowed'])

export async function testA2a(options: HttpWayOptions, { signal, areaId, connection }: TestAsked): Promise<ConnectionTest> {
  const way = new HttpWay(A2aSettingsSchema, options)
  const asked = { areaId, connection, forPerson: null }
  const known = await orFailure(way.lookedUp(asked))
  if (known instanceof CallFailure) return notAsked(known)
  const { settings } = known
  const needsNone = settings.sign_in === 'none' && settings.client_certificate !== true

  async function look(uses: Uses, door: Door): Promise<Found> {
    let found: Found | null = null
    const outcome = await way.run('read', { ...asked, uses, timeoutMs: TEST_MS }, async (system) => {
      found = await lookAt(system, door)
      return { kind: 'done', output: null, at: '', version: null, more: false, notes: [] }
    }, signal)
    if (outcome.kind === 'done') return found!
    const about = aboutSignIn(outcome)
    if (about && needsNone) return { ...about, signIn: saidNo({ code: SIGN_IN_NEEDED, message: 'The agent wants a sign-in, and the settings say that it needs none.' }) }
    return about ?? { signIn: notTested('Does the agent take the account? Not tested yet.'), canRead: saidNo(outcome) }
  }

  async function lookAt(system: OpenSystem<A2aSettings>, door: Door): Promise<Found> {
    const seen = await cardOf(system)
    const { card } = seen
    if (card.needs.length > 0) return { signIn: notTested('Does the agent take the account? Not tested yet.'), canRead: saidNo({ code: 'needs_extension', message: `The agent wants an extension of the protocol that the Runtime does not have: ${card.needs.join(', ')}.` }) }
    const line = (one: OpenSystem<A2aSettings>): Line => new Line(one, addressOf(card, settings, system.name))
    const id = crypto.randomUUID()
    const answer = await orFailure(line(system).task(id))
    // everything else is an answer to whoever may ask: most often, that there is no such task
    if (answer instanceof CallFailure && (answer.mayPass || STAYS_OUT.has(answer.code))) throw answer
    return { signIn: needsNone ? saidYes('The agent needs no sign-in.') : await signInOf(door, () => line(asStranger(system)).task(id)), canRead: skillsOf(seen), warnings: notNamed(seen) }
  }

  /** The same question without the sign-in. Where the line of a stranger breaks, only the certificate has opened it. */
  async function signInOf(door: Door, asStranger: () => Promise<unknown>): Promise<Said> {
    const answer = door.status === null ? null : await orFailure(asStranger())
    if (answer === null || (answer instanceof CallFailure && STAYS_OUT.has(answer.code))) return saidYes('The agent takes the account.')
    return notTested('The agent answers a stranger, too, so nobody knows whether the secret is right.', NOT_PROVEN)
  }

  function skillsOf({ card: { skills } }: SeenCard): Said {
    if (skills.length === 0) return saidNo({ code: 'nothing_offered', message: 'The card of the agent names no skill.' })
    return saidYes(skills.length === 1 ? 'Its card names one skill.' : `Its card names ${skills.length} skills.`, { count: skills.length })
  }

  /** An administrator has allowed them, and no agent can use them. */
  function notNamed({ card }: SeenCard): string[] {
    const names = new Set(card.skills.map(({ id }) => id))
    return Object.keys(settings.skills ?? {}).filter((id) => !names.has(id)).map((id) => `The settings allow the skill "${id}", and the card does not name it.`)
  }

  return testOverHttp({ system: `the agent "${connection}"`, address: settings.url, fetch: options.fetch ?? globalThis.fetch, ca: settings.ca, shows: settings.client_certificate === true, look, old: () => oldOf(way.lookedUp(asked)) }, signal)
}

const asStranger = (system: OpenSystem<A2aSettings>): OpenSystem<A2aSettings> => ({
  ...system,
  ask: (request, take, options) => system.ask(request, take, { ...options, withoutSignIn: true }),
})
