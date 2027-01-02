/**
 * Who hears that a source has changed, and that it is put right (CMP-8): whoever is responsible for an entry, or else who approved it last, or else everybody who may approve. Each person gets one
 * message of one look, however many changes and entries it is about, and only about entries that they may see at this moment.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { memberNow, peopleWho } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { EVERYTHING, openSources, type OpenSources } from '../access.ts'
import { nameOf } from '../needs.ts'
import { memberNamed, namesOfPeople } from '../people.ts'
import { readTexts, type TextRow } from '../store.ts'
import type { WatchEnv } from './env.ts'
import { type Judged, reasonOf } from './judge.ts'

const LINE = 200
const line = (text: string): string => (text.length > LINE ? `${text.slice(0, LINE - 1).toWellFormed()}…` : text)

/** The entries that each of these people hears of, in the order of the entries. */
async function whoHears(tx: OrgTx, keys: readonly CompanyMapKey[], without: string | null): Promise<Map<string, TextRow[]>> {
  const texts = await readTexts(tx, EVERYTHING, { keys })
  const seen = new Map<string, Set<string>>()
  /** What this person may see of them. Somebody who left, or whose sign-in is stopped, sees nothing. */
  const seenBy = async (userId: string): Promise<Set<string>> => {
    const known = seen.get(userId)
    if (known) return known
    const standing = await memberNow(tx, userId)
    const open = standing && memberAllows(standing, 'company_map.read') ? await openSources(tx, { userId, standing }) : null
    const own = new Set(open ? (await readTexts(tx, open, { keys })).map(({ kind, content }) => nameOf({ kind, id: content.id })) : [])
    seen.set(userId, own)
    return own
  }
  const whoSee = async (text: TextRow, people: readonly string[]): Promise<string[]> => {
    const all: string[] = []
    for (const one of people) if ((await seenBy(one)).has(nameOf({ kind: text.kind, id: text.content.id }))) all.push(one)
    return all
  }
  const owners = new Map<string, string | null>()
  let approvers: string[] | null = null
  const heard = new Map<string, TextRow[]>()
  for (const text of texts) {
    const owner = text.content.owner ?? ''
    if (!owners.has(owner)) owners.set(owner, owner.startsWith('person:') ? ((await memberNamed(tx, owner))?.id ?? null) : null)
    const responsible = owners.get(owner)
    let people = responsible ? await whoSee(text, [responsible]) : []
    if (people.length === 0) people = await whoSee(text, text.approvers)
    if (people.length === 0) people = await whoSee(text, (approvers ??= await peopleWho(tx, 'company_map.approve')))
    for (const one of people) if (one !== without) heard.set(one, [...(heard.get(one) ?? []), text])
  }
  return heard
}

const about = (texts: readonly TextRow[]) => ({ title: line(texts[0]!.content.title ?? texts[0]!.content.id), more: texts.length - 1 })

/** What changed: a source of the map, or a document of Knowledge (papers/changes). Its name is not for everybody who may see an entry that rests on it: null for who may not open it. */
export interface WhatChanged { id: string; /** Null: a document, which has no page of its own in the map. */ key: string | null; name?: string; nameFor?(userId: string): Promise<string | null> }
const nameIn = async ({ name, nameFor }: WhatChanged, userId: string): Promise<string | null> => { const own = nameFor ? await nameFor(userId) : name ?? null; return own === null ? null : line(own) }

/** What a look found that nobody was told. `at`: when it was; the same look tells it once, also when its program began anew. */
export async function tellOfChanges(env: Pick<WatchEnv, 'notifier'>, tx: OrgTx, source: WhatChanged, judged: readonly Judged[], at: Date): Promise<void> {
  const news = new Map<string, Judged>()
  for (const one of judged) if (one.isNews && one.finding) news.set(nameOf(one.key), news.get(nameOf(one.key)) ?? one)
  if (news.size === 0) return
  for (const [userId, texts] of await whoHears(tx, [...news.values()].map(({ key }) => key), null)) {
    const own = texts.map(({ kind, content }) => news.get(nameOf({ kind, id: content.id }))!)
    // what gives no answer any more comes first
    const what = (['stopped', 'asked', 'back'] as const).find((state) => own.some(({ finding }) => finding!.state === state)) ?? 'asked'
    const first = own.filter(({ finding }) => finding!.state === what)
    const ofFirst = new Set(first.map(({ key }) => nameOf(key)))
    await env.notifier.notify(tx, {
      type: 'company_map.source_changed', orgId: tx.orgId, recipients: [userId], dedupeKey: `company_map.source_changed:${source.id}:${at.getTime()}:${userId}`,
      payload: { source: source.key, name: await nameIn(source, userId), what, ...about(texts.toSorted((a, b) => Number(ofFirst.has(nameOf({ kind: b.kind, id: b.content.id }))) - Number(ofFirst.has(nameOf({ kind: a.kind, id: a.content.id }))))), reason: reasonOf(first.flatMap(({ finding }) => finding!.changes)).slice(0, 500) },
    })
  }
}

/** Somebody has put it right. They know it themselves. */
export async function tellOfRepair(env: Pick<WatchEnv, 'notifier'>, tx: OrgTx, source: WhatChanged, keys: readonly CompanyMapKey[], by: string, at: Date): Promise<void> {
  if (keys.length === 0) return
  const actorName = (await namesOfPeople(tx, [by]))(by)?.name ?? null
  for (const [userId, texts] of await whoHears(tx, keys, by)) {
    await env.notifier.notify(tx, {
      type: 'company_map.source_repaired', orgId: tx.orgId, recipients: [userId], actorId: by, dedupeKey: `company_map.source_repaired:${source.id}:${at.getTime()}:${userId}`,
      payload: { source: source.key, name: await nameIn(source, userId), ...about(texts), actorName: actorName === null ? null : line(actorName) },
    })
  }
}
