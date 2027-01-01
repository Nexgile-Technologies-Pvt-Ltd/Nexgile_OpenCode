/** People outside the company who were asked (FLW-9): how far each of them is, for the pages of the approval and of the question, and what they are called in the story of a run. */
import { type AskedOutside, type Json, NOT_ASKED } from '@nexgile/agent-runtime/contracts'
import { kindOf, mayRenew, personAt, standsOf, type Waiting } from '@nexgile/agent-runtime/people'
import { isLostValue } from '@nexgile/agent-runtime/record'
import { MAIL_LANGUAGES } from '@nexgile/agent-spec/mails'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { getApproval, getOutside, getQuestion, listOutside, listOutsideMails, listOutsideWords, namesOfIds, outsideIdOf, outsidePerson } from '@nexgile/agent-runtime/store'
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
  remindedAt: Time.nullable(),
  endedAt: Time.nullable(),
  /** Who took it back. */
  endedBy: z.string().nullable(),
  /** Who has added them. Null: the package names them. */
  addedBy: z.string().nullable(),
  /** They were asked in the place of this one. */
  insteadOf: Id.nullable(),
  /** Another one with the same address, who gets the only email. */
  sameAs: Id.nullable(),
  group: z.string().nullable(),
  /** Where several have to answer, or when they do not answer a question. */
  said: z.enum(['yes', 'no']).nullable(),
  reason: z.string().nullable(),
  /** The form as they filled it in. */
  answer: z.record(z.string(), z.unknown()).nullable(),
  /** A new link has the next number, and ends the one before. */
  link: z.int(),
  mails: z.array(z.object({ kind: z.enum(['asked', 'remind', 'again', 'taken_back', 'settled']), createdAt: Time, endedAt: Time.nullable(), /** Null: it is on its way. */ result: z.enum(['sent', 'unsure', 'not_needed', 'refused', 'given_up']).nullable() })),
  /** What they read: the email, and the page behind it. */
  subject: z.string(),
  text: z.string(),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  page: z.string(),
  /** The person who asks decides here, or looks after the area. */
  mayAct: z.boolean(),
  /** And there is something to do now. */
  mayRenew: z.boolean(),
  mayTakeBack: z.boolean(),
  /** Another address can be asked in their place. */
  mayReplace: z.boolean(),
})
export type OutsideView = z.input<typeof OutsideView>

/** All of them together: how many have to say yes, how it stands, and what this person may do about it (STP-3). */
export const OutsideRuleView = z.object({
  /** Null: the package names no number, so the first answer counts. */
  enough: z.union([z.int(), z.enum(['one', 'all', 'each_group'])]).nullable(),
  /** `open`: `missing` more have to say yes. `missed`: so many have said no that it cannot be reached. */
  stands: z.enum(['open', 'reached', 'missed']),
  missing: z.int(),
  yes: z.int(),
  no: z.int(),
  /** Those who were asked, each address once, and how many can be. */
  people: z.int(),
  most: z.int(),
  groups: z.array(z.object({ name: z.string(), is: z.enum(['yes', 'no', 'open']) })),
  /** Those who can still answer are too few, so people here are asked in their place. */
  isShort: z.boolean(),
  /** After so long comes the reminder, and the end. Null: the package says nothing, so it is half the time, and the end of the question itself. */
  remindMs: z.int().nullable(),
  endMs: z.int().nullable(),
  /** In these languages the package has words for somebody who is added. */
  languages: z.array(z.enum(MAIL_LANGUAGES)),
  mayAdd: z.boolean(),
  mayRemind: z.boolean(),
})
export type OutsideRuleView = z.input<typeof OutsideRuleView>

/** `may`: whether this person decides here, or looks after the area. `decides`: whether they decide it, which they give away when they add somebody. */
export async function outsideView({ store, clock }: Pick<Runtime, 'store' | 'clock'>, area: string, row: Waiting, asked: AskedOutside | undefined, { may, decides }: { may: boolean; decides: boolean }): Promise<{ outside: OutsideView[]; outsideRule: OutsideRuleView | null }> {
  if (!asked) return { outside: [], outsideRule: null }
  const kind = kindOf(row)
  const { rows, mails, words, people } = await store.inArea(area, async (tx) => {
    const rows = await listOutside(tx, kind, row.id)
    return {
      rows, mails: Map.groupBy(await listOutsideMails(tx, rows.map(({ id }) => id)), ({ outsideId }) => outsideId), words: await listOutsideWords(tx, kind, row.id, row.runId),
      people: (await namesOfIds(tx, { people: rows.flatMap(({ endedBy, addedBy }) => [endedBy, addedBy].flatMap((one) => one ?? [])) })).people,
    }
  }, 'inbox.outside')
  if (rows.length === 0) return { outside: [], outsideRule: null }
  const said = new Map(await Promise.all(words.map(async ({ id, answer }) => [id, (await store.load(area, answer)) as { answer: Json; reason: string | null }] as const)))
  const now = clock.now()
  const isOpen = row.state === 'open' && row.endsAt > now
  const nameOf = (id: string | null) => id && (people[id] ?? id)
  const outside = rows.map((one): OutsideView => {
    const { id, state, why, askedAt, endsAt, openedAt, endedAt, endedBy, linkNumber, sameAs } = one
    const { email, name, language, subject, text, page, facts = [] } = personAt(asked, one)
    const word = said.get(id)
    const canRenew = sameAs === null && mayRenew(row, one, rows, now)
    return {
      id, name, address: email, language, group: one.group, state, why: why as OutsideView['why'], askedAt, until: endsAt, openedAt, endedAt, endedBy: nameOf(endedBy), addedBy: nameOf(one.addedBy), insteadOf: one.insteadOf, sameAs, link: linkNumber,
      said: one.said, reason: word?.reason ?? null, answer: (word?.answer ?? null) as Record<string, unknown> | null, remindedAt: one.remindedAt,
      mails: (mails.get(id) ?? []).map(({ kind, createdAt, endedAt, result }) => ({ kind, createdAt, endedAt, result })), subject, text, facts, page, mayAct: may,
      mayRenew: may && canRenew, mayTakeBack: may && isOpen && state === 'asked', mayReplace: decides && canRenew,
    }
  })
  const stands = standsOf(rows)
  const all = stands?.all ?? rows.filter(({ id, sameAs }) => sameAs === null && !rows.some(({ insteadOf }) => insteadOf === id)).map(({ state, said }) => ({ group: null, is: state === 'answered' ? (said ?? 'yes') : state === 'asked' ? ('open' as const) : ('gone' as const) }))
  const how = stands?.how ?? { kind: all.some(({ is }) => is === 'yes') ? ('reached' as const) : ('open' as const), missing: 1 }
  const count = (is: 'yes' | 'no') => all.filter((one) => one.is === is).length
  const asks = isOpen && how.kind === 'open'
  return {
    outside,
    outsideRule: {
      enough: stands?.enough ?? null, stands: how.kind, missing: how.kind === 'open' ? how.missing : 0, yes: count('yes'), no: count('no'), people: all.length, most: PACKAGE_LIMITS.outsidePeople,
      groups: [...Map.groupBy(all.filter(({ group }) => group !== null), ({ group }) => group!)].map(([name, of]) => ({ name, is: of.some(({ is }) => is === 'yes') ? 'yes' : of.every(({ is }) => is === 'no') ? 'no' : 'open' })),
      isShort: asks && stands !== null && !stands.canSettle, remindMs: asked.remindMs ?? null, endMs: asked.endMs ?? null, languages: [...new Set(asked.people.map(({ language }) => language))],
      mayAdd: asks && decides && all.length < PACKAGE_LIMITS.outsidePeople, mayRemind: asks && may && rows.some(({ state, remindedAt, endsAt }) => state === 'asked' && remindedAt === null && endsAt > now),
    },
  }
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
      if (one && row) all.push({ id, one, request: row.request })
    }
    return all
  }, 'outside.names')
  const names: Record<string, string> = {}
  // up to twenty people have the same request
  const requests = new Map<string, AskedOutside | undefined>()
  for (const { id, one, request } of found) {
    const which = JSON.stringify(request)
    if (!requests.has(which)) {
      const read = await store.load(area, request).catch((err: unknown) => {
        if (isLostValue(err)) return null
        throw err
      })
      requests.set(which, (read as { outside?: AskedOutside } | null)?.outside)
    }
    const asked = requests.get(which)
    if (!asked) continue
    const { name, email } = personAt(asked, one)
    names[outsidePerson(id)] = name ?? email
  }
  return names
}
