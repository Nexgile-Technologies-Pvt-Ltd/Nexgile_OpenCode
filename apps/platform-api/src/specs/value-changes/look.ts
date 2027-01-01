/**
 * SOU-3: what somebody changed in a page, once they stopped typing. The text that the page had before (notice.ts) is compared with the one it
 * has: a value, a name or a rule that is another one now is looked for in the whole project, and what still has the old one is kept as the
 * places of a change. Nobody waits for it, and no model is asked here.
 *
 * - The same change on a second page is one change with two origins. Our own writing into the places of a change is none.
 * - Changed back while nothing else was done: the change is over. Changed once more: its new value moves on.
 * - What somebody wrote into a page with open places is read again: a place that says something else now is gone.
 * - A rule that a meeting decided anew (SOU-4) is known by its decision, not by the words that differ: what a person words otherwise is no
 *   other rule. The sentences that still tell the old one in other words are for an agent to find (kind.ts).
 *
 * The search runs before anything is held, so nobody who saves waits for it. The text before the change is deleted in the transaction that
 * keeps the change: a process that ends in between looks again, and two looks at the same time keep one.
 */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import type { ValueChangeHow } from '@nexgile/platform-client'
import { decidedRules, type DecidedText } from '@nexgile/spec-model/decided-rules'
import { likeness, isBeside, stemsIn } from '@nexgile/spec-model/value-places'
import { changeKeyOf, turnedFacts, whatChanged, type WhatChanged } from '@nexgile/spec-model/what-changed'
import { valueKey, valuesIn } from '@nexgile/spec-model/written-values'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../collab/materialize.ts'
import { projectWritingStandard } from '../templates.ts'
import { uuidArray } from '../work-items/rules.ts'
import { said } from './events.ts'
import { codeQuery, findPlaces, hasCode, pageRows, placesOnPage, placesStillThere, type FoundPlaces, type PageRow } from './find.ts'
import { LONGEST_MS, QUIET_MS, queueLook, VALUE_CHANGES_LOOK_JOB } from './notice.ts'
import { dropLook, dropPlaces, forgetOldChanges, insertChange, insertPlaces, isAsked, isExample, isForPeople, nowOf, openFlags, placeRows, readLook, readPlaces, recentChanges, writeChange, writePlaces, type ChangeRow, type FoundPlace, type LookRow, type Origin, type PlaceRow } from './store.ts'
import { queueWork } from './work.ts'

export interface LookEnv {
  db: Db
  logger: Logger
  events: SpecsEventContext
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
}

/** A decision may be older than the text that it changed: the copy of a page is written a moment later. */
const DECIDED_BEFORE_MS = 10 * 60_000
/** Suggestions that were accepted by one press were decided at most this long before the text of the page says it. */
const TOGETHER_MS = 10_000
/** How long a look waits for a suggestion that is being accepted, and how often it asks. */
const DECIDING_MS = 3_000
const AGAIN_MS = 60
/** A rule that is word for word in another page which changed at the same time moved there. */
const MOVED_MS = 10 * 60_000

const whole = <T>(env: Pick<LookEnv, 'db'>, orgId: string, name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => asPlatform(() => env.db.withOrg(orgId, fn, { name }))

interface Swap extends WhatChanged {
  found: FoundPlaces | null
}

/** Looks at a page that changed. The time when to look again, for somebody is typing; null when it is done, or there was nothing. */
export async function lookAtPage(env: LookEnv, orgId: string, documentId: string): Promise<Date | null> {
  const read = await whole(env, orgId, 'specs.value_changes.look', async (tx) => {
    const look = await readLook(tx, documentId, { lock: false })
    if (!look) return null
    const until = quietAt(look, await nowOf(tx))
    if (until) return { look, until }
    const waits = await waitsForDecision(tx, look)
    if (waits) return { look, until: waits }
    if (!env.flagEnabled({ orgId })) return { look, until: null, page: null, swaps: [] }
    const page = await pageOf(tx, look)
    if (!page || page.markdown === look.markdown) return { look, until: null, page: null, swaps: [] }
    const names = await tx.named('specs.value_changes.known_names')<{ term: string }>`select term from spec_terms where org_id = ${tx.orgId} and (project_id = ${look.projectId} or project_id is null) and state = 'agreed' limit 2000`
    const { language } = await projectWritingStandard(tx, look.projectId)
    const known = names.map((n) => n.term)
    const written = language === 'de' || language === 'fr' ? language : null
    const decided = decidedRules(page.markdown, page.kind, await decidedTexts(tx, look), { known, ...(written ? { language: written } : {}) })
    const isDecided = (c: WhatChanged) => c.facts.kind === 'rule' && decided.some((d) => likeness(stemsIn(d.was), stemsIn(c.was)) >= 0.8)
    const changes = [...whatChanged(look.markdown, page.markdown, { kind: page.kind, known, language: written }).filter((c) => !isDecided(c)), ...decided]
    const swaps: Swap[] = []
    for (const c of changes) swaps.push({ ...c, found: await placesOf(tx, look, c) })
    return { look, until: null, page, swaps }
  })
  if (!read) return null
  if (read.until) return read.until
  return whole(env, orgId, 'specs.value_changes.keep', async (tx) => {
    // whoever stores the text of a page holds the page and then writes its look: all pages first, always in the same order
    const pages = uuidArray([...new Set([documentId, ...read.swaps.flatMap((s) => s.found?.places.flatMap((p) => p.documentId ?? []) ?? [])])])
    await tx.named('specs.value_changes.keep_pages')`select id from spec_documents where org_id = ${tx.orgId} and id = any(${pages}::uuid[]) order by id for key share`
    const look = await readLook(tx, documentId)
    // another look was faster
    if (!look) return null
    const at = await nowOf(tx)
    if (look.lastAt.getTime() !== read.look.lastAt.getTime()) return new Date(at.getTime() + 200)
    await dropLook(tx, documentId)
    if (read.page) await keep(env, tx, look, read.page, read.swaps, at)
    return null
  })
}

/** The change of a page is stored a moment before its suggestion says that it was accepted, by whom and where. */
async function waitsForDecision(tx: OrgTx, look: LookRow): Promise<Date | null> {
  if (look.suggestionIds.length === 0) return null
  const [row] = await tx.named('specs.value_changes.undecided')<{ again: Date }>`
    select clock_timestamp() + ${`${AGAIN_MS} milliseconds`}::interval as again from spec_suggestions
    where org_id = ${tx.orgId} and id = any(${uuidArray(look.suggestionIds)}::uuid[]) and status = 'pending' and clock_timestamp() < ${look.lastAt}::timestamptz + ${`${DECIDING_MS} milliseconds`}::interval limit 1`
  return row?.again ?? null
}

/** When nobody will be typing any more; null when that is now. */
function quietAt(look: LookRow, now: Date): Date | null {
  if (look.atOnce || now.getTime() - look.firstAt.getTime() >= LONGEST_MS) return null
  const until = look.lastAt.getTime() + QUIET_MS
  return until > now.getTime() ? new Date(until) : null
}

const pageOf = async (tx: OrgTx, look: LookRow): Promise<PageRow | null> => (await pageRows(tx, look.projectId, tx.fragment`d.id = ${look.documentId}`))[0] ?? null

/** Where the old one still stands; null when there is no question: a rule that only moved to another page. */
async function placesOf(tx: OrgTx, look: LookRow, change: WhatChanged): Promise<FoundPlaces | null> {
  const { facts } = change
  const found = await findPlaces(tx, look.projectId, facts, { documentId: look.documentId }, { decidedIn: (await decidedBy(tx, look, change)).fileId })
  // what a meeting took out did not move
  if (facts.kind !== 'rule' || facts.near) return found
  const words = stemsIn(facts.text)
  const again = found.places.filter((p) => p.foundOn === 'page' && p.fit === 'like' && p.documentId !== look.documentId && likeness(words, stemsIn(p.written)) >= 0.95)
  if (again.length === 0) return found
  const [moved] = await tx.named('specs.value_changes.moved')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and id = any(string_to_array(${again.map((p) => p.documentId).join(',')}, ',')::uuid[]) and text_changed_at >= ${new Date(look.firstAt.getTime() - MOVED_MS)} limit 1`
  return moved ? null : found
}

async function keep(env: LookEnv, tx: OrgTx, look: LookRow, page: PageRow, swaps: readonly Swap[], at: Date): Promise<void> {
  const held = await recentChanges(tx, look.projectId, new Date(at.getTime() - 24 * 3600_000))
  const places = new Map<string, PlaceRow[]>()
  const placesOfChange = async (c: ChangeRow) => places.get(c.id) ?? (places.set(c.id, await readPlaces(tx, c.id)), places.get(c.id)!)
  const isUnderWay = (c: ChangeRow) => c.state === 'open' || c.state === 'changing' || c.state === 'going_back'

  for (const swap of swaps) {
    if (swap.found === null) continue
    if (await isOurs(held, swap, look, placesOfChange)) continue
    const origin: Origin = { documentId: look.documentId, ref: swap.ref, was: swap.before, now: swap.after }
    // changed back: what the change was about is no question any more
    const turned = turnedFacts(swap.facts)
    const undone = turned && held.find((c) => c.state === 'open' && c.changeKey === changeKeyOf(turned) && c.origins.some((o) => o.documentId === look.documentId))
    if (undone) {
      const origins = undone.origins.filter((o) => o.documentId !== look.documentId)
      Object.assign(undone, { origins: origins.length > 0 ? origins : undone.origins, documentId: origins[0]?.documentId ?? undone.documentId, state: origins.length > 0 || (await placesOfChange(undone)).some(isWritten) ? undone.state : 'over' })
      await writeChange(tx, undone, at)
      if (undone.state === 'over') await said(tx, env.events, null, undone, 'over')
      if (undone.state === 'over') continue
    }
    // decided a moment ago, and an earlier look asked about it already
    const by = swap.facts.kind === 'rule' && swap.facts.near ? (await decidedBy(tx, look, swap)).suggestionId : null
    if (by !== null && held.some((c) => !isUnderWay(c) && c.changeKey === swap.key && c.suggestionId === by)) continue
    const same = held.find((c) => isUnderWay(c) && c.changeKey === swap.key)
    if (same) {
      if (!same.origins.some((o) => o.documentId === origin.documentId && o.ref === origin.ref)) {
        same.origins = [...same.origins, origin].slice(-20)
        await writeChange(tx, same, at)
      }
      continue
    }
    // 5,000 became 10,000 a moment ago, and 12,000 now: whoever still says 5,000 has to say 12,000
    const before = held.find((c) => (c.state === 'open' || c.state === 'flagged') && c.facts.kind === swap.facts.kind && nowKeyOf(c.facts) !== '' && nowKeyOf(c.facts) === wasKeyOf(swap.facts) && c.origins.every((o) => o.documentId === look.documentId))
    if (before && swap.facts.kind === 'rule') {
      // decided once more: whoever still tells the first rule does not tell this one either
      Object.assign(before, { state: 'over' })
      await writeChange(tx, before, at)
      await said(tx, env.events, null, before, 'over')
    } else if (before && !(await placesOfChange(before)).some((p) => p.state === 'changed' || p.state === 'suggested')) {
      const facts = { ...before.facts, now: (swap.facts as { now: unknown }).now } as ChangeRow['facts']
      const found = await findPlaces(tx, look.projectId, facts, { documentId: look.documentId }, { decidedIn: (await decidedBy(tx, look, swap)).fileId })
      const key = changeKeyOf(facts)
      const other = held.find((c) => isUnderWay(c) && c !== before && c.changeKey === key)
      if (wasKeyOf(facts) !== nowKeyOf(facts) && !other) {
        const old = await placesOfChange(before)
        Object.assign(before, { state: 'open', putBy: null, putAt: null, facts, changeKey: key, now: swap.now, origins: before.origins.map((o) => ({ ...o, now: swap.after })), ...(await decidedBy(tx, look, swap)), more: found.more })
        await replacePlaces(env, tx, before, old, found.places, at)
        places.delete(before.id)
        continue
      }
      Object.assign(before, { state: 'over' })
      await writeChange(tx, before, at)
      await said(tx, env.events, null, before, 'over')
      if (other || wasKeyOf(facts) === nowKeyOf(facts)) continue
    }
    // what was decided may stand in the code alone, which only a runner can look through
    const isReadLater = swap.facts.kind === 'rule' && swap.facts.near !== undefined
    if (swap.found.places.length === 0 && !isReadLater && ((await decidedBy(tx, look, swap)).how === 'typed' || codeQuery(swap) === null || !(await hasCode(tx, look.projectId)))) continue
    await forgetOldChanges(tx, look.projectId)
    const change = await newChange(tx, look, swap, origin, at)
    const rows = placeRows(change, swap.found.places)
    await judgedBefore(tx, held, change, rows, placesOfChange)
    // somebody left them with a flag before, and decides them one after the other
    if (rows.some((p) => p.state === 'flagged') && !rows.some((p) => p.state === 'open' && p.stays === null)) continue
    if (!(await insertChange(tx, change))) continue
    held.push(change)
    await insertPlaces(tx, rows, at)
    places.set(change.id, rows)
    await said(tx, env.events, null, change, 'found', { places: rows.length })
    await queueWork(tx, change.id)
  }

  // what else is open on this page: somebody may have written it again
  for (const c of held) {
    if (c.state !== 'open') continue
    const rows = await placesOfChange(c)
    const here = rows.filter((p) => p.documentId === page.id && p.foundOn === 'page' && p.state === 'open')
    if (here.length === 0) continue
    // an example that is new was written with the new value in mind, or an agent has said already that it is right
    const examples = new Set(here.filter((p) => isExample(p, c.facts)).map((p) => p.written))
    const found = placesOnPage(page, c.facts).filter((p) => !isExample(p, c.facts) || examples.has(p.written))
    // what an agent found in other words is found again by them
    const near = c.facts.kind === 'rule' && c.facts.near ? placesStillThere(page, c.facts, new Set(here.map((p) => p.written))).filter((p) => !found.some((f) => f.written === p.written)) : []
    await replacePlaces(env, tx, c, here, [...found, ...near], at)
  }
}

const isWritten = (p: Pick<PlaceRow, 'state'>) => p.state === 'changed' || p.state === 'suggested' || p.state === 'flagged'
const wasKeyOf = (f: ChangeRow['facts']): string => (f.kind === 'value' ? valueKey(f.was) : f.kind === 'name' ? f.was.toLowerCase() : f.text)
/** '' for a rule that is gone, and for one that only says what is not part of the product: nothing takes its place. */
const nowKeyOf = (f: ChangeRow['facts']): string => (f.kind === 'value' ? valueKey(f.now) : f.kind === 'name' ? f.now.toLowerCase() : f.now === undefined || f.now === f.text ? '' : f.now)

/** Whether `text` says it: the value however it is written, or the name. */
const says = (text: string | null, facts: ChangeRow['facts'], side: 'was' | 'now'): boolean => {
  if (text === null || facts.kind === 'rule') return false
  if (facts.kind === 'name') return text.toLowerCase().includes(facts[side].toLowerCase())
  const key = valueKey(facts[side])
  return valuesIn(text).some((v) => valueKey(v) === key)
}
/** Whether it was this service that wrote it: the new value into the places of a change, or the old one back. */
async function isOurs(held: readonly ChangeRow[], swap: WhatChanged, look: LookRow, placesOfChange: (c: ChangeRow) => Promise<PlaceRow[]>): Promise<boolean> {
  const since = look.firstAt.getTime() - 1000
  for (const c of held) {
    // a sentence that one of our own suggestions took out, or wrote anew, and an example that one brought to its side of the new limit
    if ((await placesOfChange(c)).some((p) => p.suggestionId !== null && p.documentId === look.documentId && look.suggestionIds.includes(p.suggestionId) && (swap.facts.kind === 'rule' || (isExample(p, c.facts) && says(p.written, swap.facts, 'was') && says(p.nowText, swap.facts, 'now'))))) return true
    const puts = c.state === 'changing' || (c.putAt !== null && c.putAt.getTime() >= since)
    const goesBack = c.state === 'going_back' || (c.backAt !== null && c.backAt.getTime() >= since)
    if (!puts && !goesBack) continue
    const isOrigin = c.origins.some((o) => o.documentId === look.documentId && o.ref === swap.ref)
    // each place in its own way: beside "5,000 euros" there is "5000" in code, and 4,999.99 in a test
    for (const p of await placesOfChange(c)) {
      if (p.documentId !== look.documentId || p.foundOn !== 'page' || (isOrigin && !isExample(p, c.facts))) continue
      if (puts && says(p.written, swap.facts, 'was') && says(p.nowText, swap.facts, 'now')) return true
      if (goesBack && says(p.nowText, swap.facts, 'was') && says(p.written, swap.facts, 'now')) return true
    }
  }
  return false
}

/** What an earlier look at the same words said of a place counts still: nobody is asked twice. */
async function judgedBefore(tx: OrgTx, held: readonly ChangeRow[], change: ChangeRow, rows: PlaceRow[], placesOfChange: (c: ChangeRow) => Promise<PlaceRow[]>): Promise<void> {
  const keyOf = (p: PlaceRow) => JSON.stringify([p.documentId, p.objectId, p.field, p.path, p.sentence, p.at])
  const known = new Map<string, PlaceRow>()
  const flagged = new Map((await openFlags(tx, change.projectId, change.changeKey)).map((p) => [keyOf(p), p]))
  for (const c of held) if (c !== change && c.facts.kind === change.facts.kind && wasKeyOf(c.facts) === wasKeyOf(change.facts) && (c.facts.kind !== 'rule' || c.changeKey === change.changeKey)) for (const p of await placesOfChange(c)) if (p.judgedBy && p.means !== 'waiting') known.set(keyOf(p), p)
  for (const p of rows) {
    const same = known.get(keyOf(p))
    if (same) Object.assign(p, { means: same.means, why: same.why, judgedBy: same.judgedBy, ...(change.facts.kind === 'rule' ? { nowText: same.nowText } : {}) })
    const flag = flagged.get(keyOf(p))
    if (flag) Object.assign(p, { means: flag.means, why: flag.why, judgedBy: flag.judgedBy, state: 'flagged', reason: flag.reason, flagId: flag.flagId })
  }
}

/** Has the places that stand there now in the place of `old`; those that are the same keep what was said of them. */
async function replacePlaces(env: LookEnv, tx: OrgTx, change: ChangeRow, old: readonly PlaceRow[], found: readonly FoundPlace[], at: Date): Promise<void> {
  const left = [...old]
  const take = (is: (p: PlaceRow) => boolean) => {
    const i = left.findIndex(is)
    return i === -1 ? null : left.splice(i, 1)[0]!
  }
  const inPlace = (a: FoundPlace, b: FoundPlace) => a.documentId === b.documentId && a.objectId === b.objectId && a.field === b.field && a.path === b.path && a.foundOn === b.foundOn && a.written === b.written
  const matched = found.map((f) => take((p) => inPlace(p, f) && isBeside(p.mark, f.mark)) ?? take((p) => inPlace(p, f) && p.ref !== null && p.ref === f.ref))
  await dropPlaces(tx, old.map((p) => p.id))
  const all = await readPlaces(tx, change.id)
  const rows = placeRows(change, found, (all.at(-1)?.place ?? 0) + 1).map((row, i): PlaceRow => {
    const was = matched[i]
    // a comment that was left there says the value before this one: it goes when this place is decided
    return was ? { ...row, id: was.id, ...(change.facts.kind === 'rule' ? { nowText: was.nowText } : {}), means: was.means, why: was.why, judgedBy: was.judgedBy, flagId: was.foundOn === 'page' || was.foundOn === 'title' ? was.flagId : null } : row
  })
  await insertPlaces(tx, rows, at)
  const now = [...all, ...rows]
  const asks = rows.some(isAsked)
  if (!now.some((p) => p.state === 'open' && isForPeople(p))) Object.assign(change, { state: now.some(isWritten) ? 'changed' : 'over' })
  else if (asks && change.meaning !== 'asked') Object.assign(change, { meaning: 'waiting', tries: 0 })
  await writeChange(tx, change, at)
  if (change.state !== 'open') await said(tx, env.events, null, change, change.state === 'over' ? 'over' : 'changed')
  else {
    await said(tx, env.events, null, change, 'found', { places: now.length })
    if (asks) await queueWork(tx, change.id)
  }
}

/**
 * What was decided in a meeting and stands in the page since this look began: taken over as a suggestion, or accepted where the page said the
 * opposite. Of many that were accepted by one press the look knows only the first, so those of the moment before it count too.
 */
async function decidedTexts(tx: OrgTx, look: LookRow): Promise<DecidedText[]> {
  if (look.suggestionIds.length === 0) return []
  const rows = await tx.named('specs.value_changes.decided_rules')<{ kind: string; was: string | null; text: string }>`
    select m.kind, m.was, m.text
    from spec_suggestions s join spec_meeting_points m on m.org_id = s.org_id and (m.id = s.id or (m.result_type = 'comment' and m.result_id = s.answers_thread_id))
    where s.org_id = ${tx.orgId} and s.document_id = ${look.documentId} and s.status = 'accepted' and (s.id = any(${uuidArray(look.suggestionIds)}::uuid[]) or s.decided_at >= ${new Date(look.firstAt.getTime() - TOGETHER_MS)})
      and m.kind in ('add', 'change', 'remove', 'against')
    order by s.decided_at, m.position limit 100`
  return rows.map(({ kind, was, text }): DecidedText => ({ what: kind === 'add' || kind === 'remove' ? kind : 'change', was, now: text }))
}

type Decision = Pick<ChangeRow, 'how' | 'decidedBy' | 'decidedAt' | 'suggestionId' | 'fileId' | 'second'>
/** Who decided it, and where: a suggestion that was accepted, a place in a meeting, a flag, or somebody who typed it. */
async function decidedBy(tx: OrgTx, look: LookRow, swap: WhatChanged): Promise<Decision> {
  const since = new Date(look.firstAt.getTime() - DECIDED_BEFORE_MS)
  const rows = await tx.named('specs.value_changes.decisions')<{ id: string; userId: string | null; at: Date; before: string | null; after: string | null; prefix: string | null; decided: string | null; isMeeting: boolean; fileId: string | null; second: number | null; isFlag: boolean }>`
    select s.id, s.decided_by as "userId", s.decided_at as at, s.before_text as before, coalesce(s.accepted_text, s.after_text) as after, s.anchor->'quote'->>'prefix' as prefix, m.text as decided, m.id is not null as "isMeeting", m.file_id as "fileId", m.second,
      exists (select 1 from spec_comment_threads t where t.org_id = s.org_id and t.id = s.answers_thread_id and t.kind is not null) as "isFlag"
    from spec_suggestions s left join spec_meeting_points m on m.org_id = s.org_id and m.id = s.id
    where s.org_id = ${tx.orgId} and s.document_id = ${look.documentId} and s.status = 'accepted' and s.decided_at >= ${since}
    order by s.decided_at desc, s.id desc limit 100`
  const { facts } = swap
  /** The last words, as they are said: without the signs between them. */
  const lastWords = (text: string) => text.match(/[\p{L}\p{N}]+/gu)?.slice(-3).join(' ') ?? ''
  /** In the sentence that changed. A suggestion often has only the letters that differ: "5,000" to "10,000" in front of "euros". */
  const saysThere = (r: (typeof rows)[number]): boolean => {
    const [before, after] = [r.before?.trim() ?? '', r.after?.trim() ?? '']
    if (swap.now === null || before === '' || after === '' || !swap.was.includes(before) || !swap.now.includes(after)) return false
    const inFront = lastWords(r.prefix?.split('\n').at(-1) ?? '')
    for (let at = swap.before.indexOf(before); at !== -1; at = swap.before.indexOf(before, at + 1)) {
      const there = lastWords(swap.before.slice(0, at))
      if (inFront.endsWith(there) || there.endsWith(inFront)) return true
    }
    return false
  }
  const says = (r: (typeof rows)[number]): boolean => {
    const [before, texts] = [r.before ?? '', [r.after ?? '', r.decided ?? '']]
    if (facts.kind === 'value') return texts.some((text) => valuesIn(text).some((v) => valueKey(v) === valueKey(facts.now)))
    if (facts.kind === 'name') return texts.some((text) => text.toLowerCase().includes(facts.now.toLowerCase()))
    // of what is not part of the product the name of its section stands in front
    if (facts.now !== undefined) return texts.some((text) => text.includes((facts.now === facts.text ? facts.now!.slice(facts.now!.indexOf(': ') + 2) : facts.now!).replace(/…$/, '')))
    return likeness(stemsIn(facts.text), stemsIn(before)) >= 0.5 || (facts.ref !== null && before.includes(facts.ref))
  }
  const s = rows.find(saysThere) ?? rows.find(says)
  if (!s) return { how: 'typed', decidedBy: look.changedBy, decidedAt: look.lastAt, suggestionId: null, fileId: null, second: null }
  const how: ValueChangeHow = s.isMeeting ? 'meeting' : s.isFlag ? 'flag' : 'suggestion'
  return { how, decidedBy: s.userId ?? look.changedBy, decidedAt: s.at, suggestionId: s.id, fileId: s.fileId, second: s.fileId === null ? null : s.second }
}

async function newChange(tx: OrgTx, look: LookRow, swap: Swap, origin: Origin, at: Date): Promise<ChangeRow> {
  return {
    id: Bun.randomUUIDv7(),
    projectId: look.projectId,
    kind: swap.facts.kind,
    was: swap.was,
    now: swap.now,
    changeKey: swap.key,
    facts: swap.facts,
    documentId: look.documentId,
    origins: [origin],
    ...(await decidedBy(tx, look, swap)),
    state: 'open',
    meaning: 'waiting',
    meaningError: null,
    tries: 0,
    agentJobId: null,
    costUsd: 0,
    codeLooked: false,
    more: swap.found?.more ?? 0,
    error: null,
    itemId: null,
    putBy: null,
    putAt: null,
    backBy: null,
    backAt: null,
    createdAt: at,
  }
}

/** Looks at once at what changed in one go; what a person types waits for the job. */
export function watchPages(envOf: () => LookEnv): () => void {
  onDocumentMaterialized('value_changes', async ({ orgId, documentId }) => {
    const env = envOf()
    if (!env.flagEnabled({ orgId })) return
    for (let again = await lookAtPage(env, orgId, documentId); again && again.getTime() - Date.now() < 2 * AGAIN_MS; again = await lookAtPage(env, orgId, documentId)) await Bun.sleep(AGAIN_MS)
  })
  return () => offDocumentMaterialized('value_changes')
}

export function registerLook(registry: JobRegistry, envOf: () => LookEnv): void {
  if (registry.has(VALUE_CHANGES_LOOK_JOB)) return
  registry.register(VALUE_CHANGES_LOOK_JOB, {
    samplePayload: { documentId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { orgId } = ctx
      if (!orgId || typeof payload.documentId !== 'string') return
      const { documentId } = payload
      const env = envOf()
      const again = await lookAtPage(env, orgId, documentId)
      if (again) await env.db.withOrg(orgId, (tx) => queueLook(tx, documentId, again), { name: 'specs.value_changes.look_again' })
    },
  })
}
