/** Somebody outside the company who was asked, for tests of the routes: with the link of their email, and a browser that has typed the code. */
import type { AskedOutside, OutsidePerson } from '@nexgile/agent-runtime/contracts'
import { openSecret } from '@nexgile/agent-runtime/secrets'
import { type InboxKind, listOutside, listOutsideDomains, noteOutsideCode, sha256 } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { cookieName } from '../sign-in/session.ts'
import { addPerson, type TestCaller } from './callers.ts'
import { askApproval, askQuestion } from './inbox-things.ts'

export const DOMAIN = 'weber.test'
export const JONAS: OutsidePerson = { email: `jonas@${DOMAIN}`, name: 'Jonas Weber', language: 'en', subject: 'Please look at our offer 4711', text: 'We hope that it fits.', page: 'Is our offer 4711 right for you?' }
export const askedOutside = (...people: OutsidePerson[]): AskedOutside => ({ from: 'Offers', kinds: [], people, files: [] })

/** An administrator has allowed the domain of `JONAS`, once in the area. */
export async function allowDomain(program: Program, area = 'finance'): Promise<void> {
  const { store, outside } = program.runtime
  if ((await store.inArea(area, listOutsideDomains, 'test')).some(({ domain }) => domain === DOMAIN)) return
  const { id } = await addPerson(program, 'Ada', { [area]: ['administrator'] })
  await outside.rules.allowDomain(area, { domain: DOMAIN, packages: null, seen: null, reason: 'Customers answer our offers.', actor: { kind: 'person', id } })
}

export interface Invited {
  /** Of the invitation, and of the question or the approval. */
  id: string
  aboutId: string
  link: { number: number; secret: string }
  /** The address of its routes. */
  path: string
}

/** Everybody who was asked outside about this and has a link, in the order of the package. */
export async function everybodyInvitedTo(program: Program, about: InboxKind, aboutId: string, area = 'finance'): Promise<Invited[]> {
  const { store, outside } = program.runtime
  const all = await store.inArea(area, (tx) => listOutside(tx, about, aboutId), 'test')
  return all.flatMap((one) =>
    one.link === null ? [] : [{ id: one.id, aboutId, link: { number: one.linkNumber, secret: openSecret(outside.parts.keys, ['outside_link', area, one.id], one.link) }, path: `/api/v1/outside/${area}/${one.id}` }],
  )
}

/** The first person who was asked outside about this. */
export async function invitedTo(program: Program, about: InboxKind, aboutId: string, area = 'finance'): Promise<Invited> {
  const [one] = await everybodyInvitedTo(program, about, aboutId, area)
  if (!one) throw new Error(`Nobody outside was asked about ${aboutId}`)
  return one
}

export async function inviteOutside(program: Program, about: InboxKind = 'question', outside: AskedOutside = askedOutside(JONAS)): Promise<Invited> {
  await allowDomain(program)
  return await invitedTo(program, about, await (about === 'question' ? askQuestion(program, { outside }) : askApproval(program, { outside })))
}

/** The page is open in a browser, without an email with a code. */
export async function openedBy(program: Program, { id, link }: Invited, area = 'finance'): Promise<TestCaller> {
  const { store, clock, outside, settings } = program.runtime
  const at = clock.now()
  await store.inArea(area, (tx) => noteOutsideCode(tx, id, { hash: sha256(`${link.secret}:123456`), at, codes: 1, since: at }), 'test')
  const opened = await outside.desk.open({ areaId: area, id, ...link, code: '123456' })
  if (opened.kind !== 'opened') throw new Error(`The page did not open: ${opened.kind}`)
  return { id, headers: { cookie: `${cookieName(settings.address)}-outside=${opened.session}`, origin: settings.address.origin } }
}
