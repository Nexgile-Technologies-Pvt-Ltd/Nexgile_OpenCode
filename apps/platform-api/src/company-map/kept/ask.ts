/**
 * USE-3 (#2467): a page over the company map, asked now with the rights of one person (docs/cloud/data-questions.md, "A page over the company map"): when somebody keeps an answer, opens its page or
 * asks it again in a chat, and when the clock does.
 *
 * It keeps a question in the names of the map, and no statement. So it is asked through `askAcross` like any other one, it is counted as the map says it today, and it is all or nothing: one source
 * that does not answer gives no number. The page needs to know what the answer went by, and that is read out of the record of the question, which has no row and no key.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey, DataAnswerCard, DataAnswerLook, DataNoAnswer, DataReason } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { rulesOf, whyNotForOthers } from '../../data-connections/ask.ts'
import { type DataEnv, isThere } from '../../data-connections/env.ts'
import { clockOf } from '../../data-connections/place.ts'
import { type KeptAsked, type KeptCard, type OfMap, pageById, type PageAsker, type PageRow, setSources } from '../../data-connections/pages.ts'
import { type Asker, connectionFor, statementsAcross } from '../../data-connections/store.ts'
import { openSources } from '../access.ts'
import { askerNow, stillHas } from '../across/ask.ts'
import type { AcrossRow } from '../across/asked.ts'
import { HOW_MANY } from '../ask/store.ts'
import { askMapForAnswer, countedIn } from '../ask/with-map.ts'
import { withThoseOfThen } from './older.ts'
import { usedVersions } from '../versions/store.ts'
import { reportUse } from '../versions/uses.ts'

/** What a page over the map keeps of its question. */
export interface MapQuestionKept {
  title: string
  /** One SELECT over the names of the map, and the same in another way. */
  statement: string
  checkStatement: string | null
  look: DataAnswerLook
  noteIds: readonly string[]
}
export interface AskingKept extends Asker {
  orgId: string
  userId: string
  isForOthers?: boolean
  /** Nobody waits for it. */
  isProgram?: boolean
  isAgain: boolean
  ids?: { asked: string; checked: string }
  /** The numbers of the page, when this person may see them: for times of which the sources have no rows any more. */
  kept?: KeptCard | null
}
/** What an answer went by, for the page that keeps it. */
export interface WentBy extends OfMap {
  entries: CompanyMapKey[]
}
export type AnsweredKept = { card: DataAnswerCard; by: WentBy } | { no: DataNoAnswer; reason: DataReason | null; hasChanged?: boolean }

/** Who may see which pages: with the company map while it is switched on. */
export async function pageAsker(env: Pick<DataEnv, 'mapIsOn'>, tx: OrgTx, { userId, manages }: { userId: string | null; manages: boolean }): Promise<PageAsker> {
  const standing = env.mapIsOn(tx.orgId) && userId !== null ? await memberNow(tx, userId) : null
  return { userId, manages, map: standing && (await openSources(tx, { userId, standing, isPerson: false })) }
}

/** Throws `forbidden` when they may not ask any more. */
export async function askKept(env: DataEnv, { orgId, userId, manages, isForOthers, isProgram, isAgain, ids, kept }: AskingKept, { title, statement, checkStatement, look, noteIds }: MapQuestionKept, signal: AbortSignal): Promise<AnsweredKept> {
  const asking = { orgId, userId, manages, isForOthers, ...(isProgram && { isProgram }) }
  const answered = await askMapForAnswer(env, asking, { title, query: statement, checkQuery: checkStatement, look, noteIds, isCount: look.valueColumn === HOW_MANY, isAgain, ids }, signal)
  if (!('card' in answered)) return { no: answered.no, reason: answered.reason ?? null, ...(answered.hasChanged && { hasChanged: true }) }
  const { question, days } = answered
  const card = kept ? await withThoseOfThen(env, asking, { title, question: question.question, numbers: question.uses.flatMap(({ kind, id }) => (kind === 'number' ? [id] : [])), days }, answered.card, kept, signal) : answered.card
  const asked = await env.db.withOrg(orgId, async (tx) => { const second = card.checked === null ? {} : await statementsAcross(tx, card.checked); return together(await statementsAcross(tx, card.asked!), second) }, { name: 'data.page_of_map' })
  const by = wentBy(question, asked)
  // a page is there for whoever may ask its sources, so it needs one
  return by.sources.length === 0 ? { no: { why: 'other', message: 'This question reaches no source, so there is nothing to keep.' }, reason: null } : { card: { ...card, period: card.period ?? periodOf(question.question, days) }, by }
}

const together = (one: KeptAsked, other: KeptAsked): KeptAsked => Object.fromEntries([...new Set([...Object.keys(one), ...Object.keys(other)])].sort().map((id) => [id, [...new Set([...(one[id] ?? []), ...(other[id] ?? [])])].sort()]))
/** A part that nobody had to ask, since the part before had no key for it, belongs to the answer all the same. */
const wentBy = ({ uses, parts, mapVersionAt }: AcrossRow, asked: KeptAsked): WentBy => ({
  entries: uses.map(({ kind, id }) => ({ kind, id })), asked, versionAt: mapVersionAt?.toISOString() ?? null, sources: [...new Set([...parts.map(({ connectionId }) => connectionId), ...Object.keys(asked)])].sort(),
})

/** "last month" in the question is another month now, and the card says which one: `Last month, 2026-12-01 to 2026-12-31`. Null: the question has no time, or several. */
export function periodOf(question: string, days: string): string | null {
  const said = [...new Set([...question.matchAll(/\bduring\s*\(\s*'([^']{1,60})'/gi)].map(([, words]) => words!.trim()))]
  if (said.length !== 1) return null
  const [words] = said as [string]
  const range = days.split(/(?<=\.) /).find((fact) => fact.startsWith(`"${words}" is `))?.slice(words.length + 6).replace(/\.$/, '')
  return /\d{4}-\d\d/.test(words) || range === undefined ? words : `${words[0]!.toUpperCase()}${words.slice(1)}, ${range}`
}

/**
 * The digest of what a page shows of its sources for this person: the same one as that of its kept numbers, and they are shown. Another rule for rows, a hidden column or another person where each
 * one sees their own rows, and they are shown to nobody. The same when somebody says by which clock a source writes its times: the days and months of the kept numbers were other ones. Null: one of the sources would not be asked any more.
 */
export async function rulesOfKept(tx: OrgTx, env: Pick<DataEnv, 'mapIsOn'>, asked: KeptAsked, asker: { userId: string; manages: boolean }): Promise<string | null> {
  const hash = createHash('sha256')
  for (const [id, statements] of Object.entries(asked).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const connection = await connectionFor(tx, id, asker)
    const rules = connection && isThere(env, tx.orgId, connection) ? await rulesOf(tx, connection, statements, asker) : null
    if (rules === null) return null
    hash.update(`\0${id} ${rules}`)
    const clock = clockOf(connection!)
    if (clock !== null) hash.update(`\0clock ${clock}`)
  }
  return hash.digest('hex')
}

/** Why what these sources were asked cannot be given to a channel. Null: it can. */
export async function whyKeptNotForOthers(tx: OrgTx, asked: KeptAsked, asker: Asker): Promise<string | null> {
  for (const [id, statements] of Object.entries(asked)) {
    const connection = await connectionFor(tx, id, asker)
    const why = connection && (await whyNotForOthers(tx, connection, statements))
    if (why) return why
  }
  return null
}

/** What a page goes by, for "Who uses it" (CMP-7). `versionAt`: the version of its kept numbers. */
export const goesBy = (tx: OrgTx, pageId: string, { entries }: Pick<WentBy, 'entries'>, versionAt: string | null, at: Date): Promise<void> =>
  reportUse(tx, { part: 'answer', id: pageId, entries, version: versionAt === null ? null : { at: versionAt, number: null }, at })

/** A page gave an answer. The map can say by now that it comes out of other sources, and then the page is there for whoever may ask those. */
export async function wasAsked(env: DataEnv, tx: OrgTx, page: AskedPage, by: WentBy, { userId, isKept, at }: { userId: string; isKept: boolean; at: Date }): Promise<void> {
  if (await isTheirsAlone(env, tx, page, by, userId)) return
  await setSources(tx, page.id, by.sources)
  await goesBy(tx, page.id, by, isKept ? by.versionAt : ((await usedVersions(tx, 'answer', [page.id])).get(page.id) ?? by.versionAt), at)
}
type AskedPage = Pick<PageRow, 'id' | 'createdBy' | 'statement' | 'look'>

/**
 * Whether somebody else got their answer out of a source that whoever keeps the page may not ask, while the page goes on for them as before. Of customers in two systems the CRM says which ones there
 * are, and for whoever may not ask the CRM it is Billing. When a colleague who may opens the page, that takes it from nobody.
 */
async function isTheirsAlone(env: DataEnv, tx: OrgTx, { id, createdBy, statement, look }: AskedPage, { sources }: WentBy, userId: string): Promise<boolean> {
  if (createdBy.id === null || createdBy.id === userId) return false
  const keeper = await askerNow(tx, { userId: createdBy.id })
  if (!keeper) return false
  let isOpen = true
  for (const source of sources) if (isOpen) isOpen = (await connectionFor(tx, source, keeper)) !== null
  return !isOpen && (await pageById(tx, id, await pageAsker(env, tx, keeper))) !== null && stillHas(env, tx, keeper, countedIn(statement, look.valueColumn === HOW_MANY))
}

/** Where something about a page stands in the audit log: at its database, or at the first of its sources with how many there are. */
export function auditOf({ id, connection, sources }: Pick<PageRow, 'id' | 'sources'> & { connection: { id: string; name: string } | null }): [string, { connection: string; sources?: number }] {
  const first = connection ?? sources[0]
  return [first?.id ?? id, { connection: first?.name ?? 'gone', ...(connection === null && { sources: sources.length }) }]
}
