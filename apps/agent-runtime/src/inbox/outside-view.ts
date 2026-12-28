/** People outside the company who were asked (FLW-9): how far each of them is, for the pages of the approval and of the question, and what they are called in the story of a run. */
import { type AskedOutside, NOT_ASKED } from '@nexgile/agent-runtime/contracts'
import { MAIL_LANGUAGES } from '@nexgile/agent-spec/mails'
import { type AreaTx, getApproval, getOutside, getQuestion, type InboxKind, listOutside, listOutsideMails, namesOfIds, outsideIdOf, outsidePerson } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'

export const OutsideView = z.object({
  id: Id,
  name: z.string().nullable(),
  /** As the case has it: where the area hides addresses, it is a sign such as `[email 1]`. */
  address: z.string(),
  language: z.enum(MAIL_LANGUAGES),
  /** `closed`: too many wrong codes. `not_allowed`: `why` says it, and nobody got an email or can answer any more. */
  state: z.enum(['asked', 'answered', 'not_needed', 'taken_back', 'over', 'closed', 'not_delivered', 'not_allowed']),
  why: z.enum(NOT_ASKED).nullable(),
  askedAt: Time,
  /** The link is good until then. */
  until: Time,
  /** When they typed the right code, the last time. */
  openedAt: Time.nullable(),
  endedAt: Time.nullable(),
  /** Who took it back. */
  endedBy: z.string().nullable(),
  /** A new link has the next number, and ends the one before. */
  link: z.int(),
  mails: z.array(z.object({ kind: z.enum(['asked', 'remind', 'again', 'taken_back']), createdAt: Time, endedAt: Time.nullable(), /** Null: it is on its way. */ result: z.enum(['sent', 'unsure', 'not_needed', 'refused', 'given_up']).nullable() })),
  /** What they read: the email, and the page behind it. */
  subject: z.string(),
  text: z.string(),
  page: z.string(),
  /** The person who asks decides here, or looks after the area. */
  mayAct: z.boolean(),
  /** And there is something to do now. */
  mayRenew: z.boolean(),
  mayTakeBack: z.boolean(),
})
export type OutsideView = z.input<typeof OutsideView>

/** `may`: whether this person decides here, or looks after the area. `asked`: of the request, as somebody reads it who sees its values. */
export async function outsideView(tx: AreaTx, about: { kind: InboxKind; id: string; isOpen: boolean }, asked: AskedOutside | undefined, may: boolean): Promise<OutsideView[]> {
  if (!asked) return []
  const rows = await listOutside(tx, about.kind, about.id)
  const mails = Map.groupBy(await listOutsideMails(tx, rows.map(({ id }) => id)), ({ outsideId }) => outsideId)
  const { people } = await namesOfIds(tx, { people: rows.flatMap(({ endedBy }) => endedBy ?? []) })
  const isAnswered = rows.some(({ state }) => state === 'answered')
  return rows.map(({ id, place, state, why, askedAt, endsAt, openedAt, endedAt, endedBy, linkNumber }) => {
    const { email, name, language, subject, text, page } = asked.people[place]!
    return {
      id, name, address: email, language, state, why: why as OutsideView['why'], askedAt, until: endsAt, openedAt, endedAt, endedBy: endedBy && (people[endedBy] ?? endedBy), link: linkNumber,
      mails: (mails.get(id) ?? []).map(({ kind, createdAt, endedAt, result }) => ({ kind, createdAt, endedAt, result })), subject, text, page, mayAct: may,
      mayRenew: may && about.isOpen && !isAnswered && state !== 'not_needed', mayTakeBack: may && about.isOpen && state === 'asked',
    }
  })
}

/** What the person is called who decided or answered, when it was one of them. */
export function nameOfOutside(outside: readonly OutsideView[], person: string): string | null {
  const one = outside.find(({ id }) => id === outsideIdOf(person))
  return one ? (one.name ?? one.address) : null
}

/** The names of `outside:<id>` in a list of people, for whoever sees the values of these cases. Whom nobody knows any more is left out. */
export async function namesOutside({ store }: Pick<Runtime, 'store'>, area: string, people: readonly string[]): Promise<Record<string, string>> {
  const ids = [...new Set(people)].flatMap((person) => outsideIdOf(person) ?? [])
  if (ids.length === 0) return {}
  const found = await store.inArea(area, async (tx) => {
    const all = []
    for (const id of ids) {
      const one = await getOutside(tx, id)
      const row = one && (one.about === 'approval' ? await getApproval(tx, one.aboutId) : await getQuestion(tx, { id: one.aboutId }))
      if (one && row) all.push({ id, place: one.place, request: row.request })
    }
    return all
  }, 'outside.names')
  const names: Record<string, string> = {}
  for (const { id, place, request } of found) {
    const one = ((await store.load(area, request)) as { outside?: AskedOutside } | null)?.outside?.people[place]
    if (one) names[outsidePerson(id)] = one.name ?? one.email
  }
  return names
}
