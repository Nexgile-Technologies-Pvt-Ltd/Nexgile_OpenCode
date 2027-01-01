/**
 * Back to an earlier version of the company map (CMP-7, docs/cloud/company-map-versions.md, "Go back"). It makes a new version in which the texts of then count again. Nothing is
 * overwritten: every text, every version and every decision stays.
 *
 * Going back is an approval, with the same rules as any other: a person with the right to approve, who sees everything that changes by it, and who has not written the text that counts
 * again. Where an action needs several people, those who approved this text then count, beside the one who goes back. It is one decision: all of it happens, or nothing.
 *
 * - What counted then and says something else now, or is gone, says again what it said then.
 * - What was made since then is a draft again, and counts for nobody.
 * - A change that waits goes on waiting, beside the text that counts then.
 * - What somebody stopped since then counts again.
 * - What says the same as then stays as it is. So does one that is outdated by now because its source changed: that source is another one, whatever version counts.
 */
import type { OrgTx } from '@nexgile/db'
import type { MapEntry } from '@nexgile/agent-ontology/entry'
import { COMPANY_MAP_VERSION_LIMITS as L, type CompanyMapBack, type CompanyMapBackConflict, type CompanyMapBecame, type CompanyMapRefusal, type CompanyMapWentBack } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { nameOf, namesIn } from '../needs.ts'
import { withoutClosedParts } from '../parts.ts'
import { isAlone } from '../people.ts'
import { bare, begin, me, needs, outdatedText, record, settle, type Decider, type MapEnv, type Outcome, type Situation } from '../service.ts'
import { headThatCounts, markOf, readEntries, readTexts, titleOf, type CompanyEntry, type MapRow, type NewRow, type TextRow } from '../store.ts'
import { neededHere, notThere } from '../view.ts'
import { versionAt } from './store.ts'
import { versionFor } from './versions.ts'

const SENTENCES: Partial<Record<CompanyMapRefusal, string>> = {
  changed: 'Something else counts now than when you looked. Look at what goes back again.',
  more: 'There is more in this version than you may see. Choose the entries that go back, or somebody who may ask all of the sources has to do it.',
  some: 'Some of these entries cannot go back, so none of them did.',
}
class CannotGoBack extends ApiError {
  constructor(reason: CompanyMapRefusal, details: Omit<CompanyMapBackConflict, 'reason'> = {}) {
    super('conflict', SENTENCES[reason] ?? 'This cannot go back.', { details: { reason, ...details } satisfies CompanyMapBackConflict })
  }
}

const everything = { all: true, keys: new Set<string>() }
const byName = (rows: readonly TextRow[]): Map<string, TextRow> => new Map(rows.map((row) => [nameOf({ kind: row.kind, id: row.content.id }), row]))

/** It counted then, and a person has stopped it since. */
const wasStopped = (then: TextRow | undefined, now: TextRow | undefined): boolean => then?.state === 'approved' && now?.state === 'outdated' && now.outdated?.by.kind === 'person'

/** The entry as it is written, with this text as the one that counts. A change that waits stays beside it. */
function counting(now: Situation, row: MapRow, then: TextRow, note: string): { row: NewRow; text: NonNullable<Outcome['text']> } {
  const { removed: _removed, writers, documents, ...rest } = bare(row)
  const { approved: _approved, inUse: _inUse, outdated: _outdated, ...written } = row.entry
  const isOwnText = row.digest !== then.digest && !row.removed && (row.entry.state === 'draft' || row.entry.state === 'tested')
  const { checks: _checks, open: _open, ...bareEntry } = written
  const entryWith = (state: 'approved' | 'outdated', about: Pick<MapEntry, 'approved' | 'outdated'>): CompanyEntry =>
    isOwnText
      ? { ...written, ...(state === 'approved' ? { inUse: { content: then.content, approved: about.approved! } } : { outdated: about.outdated! }) }
      : { ...bareEntry, content: then.content, state, ...about, ...(then.checks && { checks: then.checks }) }
  const common = { ...rest, documents: { ...documents, ...then.documents }, restart: true as const, ...(isOwnText && writers && { writers }) }
  const revision = row.revision + 1
  // it gave no answer then, so it gives none again
  if (then.state === 'outdated') return { row: { ...common, entry: entryWith('outdated', { approved: then.approved, outdated: then.outdated! }) }, text: outdatedText(then, then.outdated!, revision) }
  const approved = { by: me(now).id, at: now.at.toISOString(), digest: then.digest, tested: then.approved.tested, ...(note !== '' && { note }) } as TextRow['approved']
  const approvers = [...new Set([...then.approvers, now.act.person.userId])]
  return {
    row: { ...common, approvers, entry: entryWith('approved', { approved }) },
    text: { entry: { kind: then.kind, content: then.content, state: 'approved' } as CompanyEntry, state: 'approved', revision, approved, approvers, writers: then.writers, ...(then.documents && { documents: then.documents }), ...(then.checks && { checks: then.checks }) },
  }
}

/** It did not count then, so nobody has approved it for what counts now. Whoever wrote what counted still cannot approve it alone. */
function draftAgain(row: MapRow, counted: TextRow): NewRow {
  const { writers, approvers: _approvers, ...rest } = bare(row)
  const { approved: _approved, inUse: _inUse, outdated: _outdated, ...written } = row.entry
  const isWaiting = row.entry.state === 'draft' || row.entry.state === 'tested'
  const { checks: _checks, ...unchecked } = written
  return { ...rest, entry: isWaiting ? written : { ...unchecked, state: 'draft' }, writers: [...new Set([...(writers ?? []), ...counted.writers])], restart: true }
}

/** Why this person does not bring this text back, or null. */
function whyNot(now: Situation, then: TextRow): CompanyMapRefusal | null {
  const { userId } = now.act.person
  if (then.state === 'outdated') return null
  if (then.writers.includes(userId) && !isAlone(now.people)) return 'you_wrote'
  return new Set([...then.approvers, userId]).size < neededHere({ kind: then.kind, content: then.content } as CompanyEntry, now) ? 'more_people' : null
}

const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

export async function goBack(env: MapEnv, tx: OrgTx, act: Decider, { to, seen, entries: chosen, note }: z.output<typeof CompanyMapBack>): Promise<CompanyMapWentBack> {
  const now = await begin(env, tx, act)
  needs(now, 'company_map.approve')
  const then = await versionAt(tx, to)
  if (!then) throw invalid('body.to', 'Nothing had counted yet at this moment.')
  // the same answer as for everybody who decides about what is not any more as they saw it
  if ((await versionFor(tx, now.open))?.at.toISOString() !== seen) throw new CannotGoBack('changed')

  const keys = chosen ? { keys: chosen } : {}
  const [was, is] = [byName(await readTexts(tx, everything, { ...keys, version: then.version })), byName(await readTexts(tx, everything, keys))]
  const names = [...new Set([...was.keys(), ...is.keys()])].filter((name) => was.get(name)?.digest !== is.get(name)?.digest || wasStopped(was.get(name), is.get(name))).sort()
  const keyFor = (name: string) => { const { kind, content: { id } } = (was.get(name) ?? is.get(name))!; return { kind, id } }
  const rows = new Map((await readEntries(tx, names.map(keyFor), now.open)).map((row) => [nameOf({ kind: row.entry.kind, id: row.entry.content.id }), row]))

  // what somebody does not see they do not decide about, and for them it is one that is not there
  if (chosen) {
    const visible = new Set([...byName(await readTexts(tx, now.open, { keys: chosen, version: then.version })).keys(), ...byName(await readTexts(tx, now.open, { keys: chosen })).keys()])
    if (chosen.some((key) => !visible.has(nameOf(key)))) throw notThere()
  }
  const isWhole = async (name: string): Promise<boolean> => {
    const row = rows.get(name)
    if (!row) return false
    const texts = [was.get(name), is.get(name)].flatMap((text) => (text ? [{ kind: text.kind, content: text.content }] : []))
    return (await withoutClosedParts(tx, now.open, 'texts', [...texts, { kind: row.entry.kind, content: row.entry.content }])).every(({ more }) => !more)
  }
  if (!now.open.all) for (const name of names) if (!(await isWhole(name))) throw new CannotGoBack('more')

  const reasons = names.flatMap((name) => {
    const old = was.get(name)
    if (!old) return []
    const why = whyNot(now, old)
    if (why) return [{ ...keyFor(name), title: titleOf(old.content), reason: why }]
    return []
  })
  if (chosen && reasons.length === 0) reasons.push(...(await missingBeside(now, then.version, names.flatMap((name) => was.get(name) ?? []), new Set(names))))
  if (reasons.length > 0) throw new CannotGoBack('some', { entries: reasons.slice(0, L.page), total: reasons.length })

  const total: Record<CompanyMapBecame, number> = { new: 0, changed: 0, outdated: 0, gone: 0 }
  const outcomes = names.map((name): Outcome => {
    const [row, old, counted] = [rows.get(name)!, was.get(name), is.get(name)]
    total[!old ? 'gone' : old.state === 'outdated' ? 'outdated' : counted ? 'changed' : 'new']++
    const base = { key: keyFor(name), before: row, note, area: row.area, audit: () => Promise.resolve() }
    return old ? { ...base, ...counting(now, row, old, note), digestAfter: old.digest } : { ...base, row: draftAgain(row, counted!), text: null, digestAfter: null }
  })
  if (outcomes.length === 0) return { version: null, waits: false, total }
  // one decision is one row: which entries it was about stands beside the version
  outcomes[0]!.audit = (version) => record(env, tx, act, 'company_map.went_back', { to: then.version, version: version!, chosen: chosen !== undefined, entries: outcomes.length, ...total })
  const version = await settle(act.person, now, 'back', outcomes, note)
  return { version: markOf(now.open, { version: version!, at: now.at }), waits: (await headThatCounts(tx)).waits, total }
}

/** Of a choice: entries that would name one which counted then, counts no more, and was not chosen. They would give no answer. */
async function missingBeside({ tx }: Situation, version: number, texts: readonly TextRow[], chosen: ReadonlySet<string>): Promise<NonNullable<CompanyMapBackConflict['entries']>> {
  const named = new Map(texts.map((text) => [text, namesIn(text.kind, text.content).filter((key) => !chosen.has(nameOf(key)))]))
  const keys = [...named.values()].flat()
  const [then, now] = [byName(await readTexts(tx, everything, { keys, version })), byName(await readTexts(tx, everything, { keys }))]
  return texts.filter((text) => named.get(text)!.some((key) => then.has(nameOf(key)) && !now.has(nameOf(key)))).map((text) => ({ kind: text.kind, id: text.content.id, title: titleOf(text.content), reason: 'not_complete' as const }))
}
