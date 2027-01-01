/**
 * What an organisation keeps in code about its map, one entry after the other (USE-9, docs/cloud/company-map-as-code.md): what the settings API and the Terraform provider work with.
 *
 * The code proposes, and people decide. What it says is a draft, or waits beside what a person wrote, as with every program. So the map can say something else than the code for days, and a program that
 * asks "is it as I said?" has to get an answer on which it can rest: `sayingOf` gives back what the code said while that waits or while a person goes on with it, and what was approved as soon as
 * somebody approved something newer. Then the code is behind, and its next plan shows that.
 *
 * For that the entry remembers what the code said last (`InCode`). That is no second text of the entry: nobody gets it who may not write, and nothing counts because of it.
 */
import type { OrgTx } from '@nexgile/db'
import { contentText, textDigest, type EntryContent } from '@nexgile/agent-ontology/entry'
import { COMPANY_MAP_FILE_LIMITS as L, COMPANY_MAP_LIMITS as M, type CompanyMapKept, type CompanyMapKeptState, type CompanyMapKey } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { digestOf } from '../../studio/ontology/store.ts'
import { withoutQuotes } from '../../studio/ontology/view.ts'
import { mayWrite, openSources, type OpenSources, type Viewer } from '../access.ts'
import { putFinds } from '../drafts.ts'
import { isGroup, nameOf } from '../needs.ts'
import { forFile, withoutPapers } from '../papers/hide.ts'
import { withoutClosedParts } from '../parts.ts'
import { memberNamed } from '../people.ts'
import { bare, isApproved, mapIsFull, record, type MapEnv } from '../service.ts'
import { asEntry, beginWrite, countEntries, endWrite, insertDecisions, keyOfRow, keysInCode, lockMap, readEntry, readEntries, readTexts, titleOf, writeAbout, writeEntries, type CompanyEntry, type InCode, type MapHead, type MapRow, type NewDecision, type NewRow } from '../store.ts'
import { closedFor, openOnes } from '../view.ts'
import { coming, findOf, look, mistakesIn, type BringingIn } from './bring-in.ts'
import { fileOf, readContent, type FileMistake } from './format.ts'

/** The program that these drafts are from. */
const FROM = 'code'

const refused = (reason: 'taken_out' | 'refused' | 'more', message: string): ApiError => new ApiError('conflict', message, { details: { reason } })

// ── what the map says, as far as the code is concerned ───────────────────────

type Said = Extract<InCode, { content: EntryContent }>
const saidIn = ({ inCode }: Pick<MapRow, 'inCode'>): Said | null => (inCode && 'content' in inCode ? inCode : null)

interface Saying {
  content: EntryContent
  digest: string
  state: CompanyMapKeptState
}
/** `row`: the entry as it is written, for whoever may write it. `approved`: what somebody approved last, as the caller may see it. Null: for the code there is no such entry. */
function sayingOf(row: MapRow | undefined, approved: (Saying & { at: string }) | null): Saying | null {
  if (!row?.inCode) return approved
  // the code took it out, and somebody still has to say yes. Did they say no, it is an entry like the others again
  if ('gone' in row.inCode) return row.leaving ? null : approved
  const { content, digest, waits, at } = row.inCode
  const said = { content, digest }
  if (approved?.digest === digest) return { ...said, state: approved.state }
  const { state, writtenBy, proposals } = row.entry
  const isDraft = state === 'draft' || state === 'tested'
  if ((isDraft && row.digest === digest) || proposals?.some((one) => one.whole && one.digest === waits)) return { ...said, state: 'waits' }
  if (approved && approved.at > at) return approved
  return isDraft && writtenBy.kind === 'person' ? { ...said, state: 'in_work' } : approved
}

/** These entries as a program reads them that keeps them in code. One that is not there for it is left out. */
async function keptOnes(tx: OrgTx, viewer: Viewer, open: OpenSources, keys: readonly CompanyMapKey[]): Promise<CompanyMapKept[]> {
  const texts = await readTexts(tx, open, { keys })
  const shown = await withoutClosedParts(tx, open, 'texts', texts)
  const approved = new Map<string, Saying & { at: string; area: string | null }>()
  for (const [index, { kind, content, digest, state, area, approved: { at } }] of texts.entries()) {
    const cut = shown[index]!
    approved.set(nameOf({ kind, id: content.id }), { content: cut.content, digest: cut.more ? (await digestOf(asEntry({ kind, content: cut.content } as CompanyEntry)))! : digest, state, at, area })
  }
  const written = mayWrite(viewer) ? await readEntries(tx, keys, open) : []
  const cut = await withoutClosedParts(tx, open, 'entries', written.map(({ entry }) => entry))
  const rows = new Map<string, MapRow>()
  for (const [index, row] of written.entries()) {
    const said = saidIn(row)
    if (cut[index]!.more || (said && (await openOnes(tx, open, row.entry.kind, [{ content: said.content }])).length === 0)) continue
    rows.set(nameOf(keyOfRow(row)), row)
  }
  const kept: CompanyMapKept[] = []
  for (const key of keys) {
    const row = rows.get(nameOf(key))
    const counts = approved.get(nameOf(key)) ?? null
    const saying = row?.removed ? null : sayingOf(row, counts)
    if (!saying) continue
    const shown = forFile(withoutPapers(saying.content, open.closed))
    const content = withoutQuotes(shown, await closedFor(tx, viewer, row ?? texts.find((text) => text.kind === key.kind && text.content.id === key.id)!, [shown]))
    // the digest of the whole would tell that there is more
    const digest = shown === saying.content ? saying.digest : (await digestOf(asEntry({ kind: key.kind, content: shown } as CompanyEntry)))!
    kept.push({ ...key, title: titleOf(content), area: row ? row.area : counts!.area, file: fileOf(key), state: saying.state, content, digest, saidAt: (row && saidIn(row)?.at) ?? null })
  }
  return kept
}

export async function keptOne(tx: OrgTx, viewer: Viewer, key: CompanyMapKey): Promise<CompanyMapKept> {
  const [kept] = await keptOnes(tx, viewer, await openSources(tx, viewer), [key])
  if (!kept) throw new ApiError('not_found')
  return kept
}

/** A page of them, in the order of `number-turnover`. It can have fewer than `limit`, and the next one is there all the same. */
export async function keptPage(tx: OrgTx, viewer: Viewer, { limit, cursor }: { limit: number; cursor?: string | undefined }): Promise<{ items: CompanyMapKept[]; nextCursor: string | null }> {
  const after = cursor === undefined ? null : Buffer.from(cursor, 'base64url').toString()
  if (after !== null && (!/^[a-z]+-[a-zA-Z0-9_-]{1,64}$/.test(after) || Buffer.from(after).toString('base64url') !== cursor)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that an answer gave' }] })
  const open = await openSources(tx, viewer)
  const keys = await keysInCode(tx, open, { after, written: mayWrite(viewer), limit: limit + 1 })
  const page = keys.slice(0, limit)
  const last = keys.length > limit ? page.at(-1)! : null
  return { items: await keptOnes(tx, viewer, open, page), nextCursor: last && Buffer.from(`${last.kind}-${last.id}`).toString('base64url') }
}

// ── what the code says ───────────────────────────────────────────────────────

const DAY_START = /^(\d{4}-\d{2}-\d{2})T00:00:00Z$/
/** Terraform reads a day without quotes in YAML as a moment. */
function withDays(content: Record<string, unknown>): Record<string, unknown> {
  if (!isGroup(content.valid)) return content
  return { ...content, valid: Object.fromEntries(Object.entries(content.valid).map(([side, day]) => [side, typeof day === 'string' ? day.replace(DAY_START, '$1') : day])) }
}

/** The digest under which the map would have this content: with days as days, and a person by their id. Null: no entry can be like this. */
export async function digestOfContent(tx: OrgTx, { kind, id }: CompanyMapKey, sent: Record<string, unknown>): Promise<string | null> {
  const read = readContent({ kind, id }, withDays(sent)).entries[0]
  if (!read) return null
  const { owner } = read.content
  const person = typeof owner === 'string' && owner.startsWith('person:') ? await memberNamed(tx, owner) : null
  return digestOf(asEntry({ kind, content: { ...read.content, ...(person && { owner: `person:${person.id}` }) } } as CompanyEntry))
}

/** One write of the map that is made before what the code says now comes in, or when it goes. */
async function write(env: MapEnv, tx: OrgTx, head: MapHead, by: BringingIn, row: MapRow, next: NewRow, steps: ReadonlyArray<{ decision: NewDecision['decision']; audit: 'company_map.entry_brought_back' | 'company_map.entry_kept' | 'company_map.entry_wanted_out' | 'company_map.entry_taken_out' | 'company_map.proposal_turned_down'; digestAfter: string | null }>): Promise<void> {
  const write = beginWrite(head, env.now())
  const key = keyOfRow(row)
  await writeEntries(tx, write, [next])
  await insertDecisions(tx, write, steps.map(({ decision, digestAfter }) => ({ key, decision, digest: row.digest, digestAfter, revision: row.revision, personId: null, note: '' })), null, new Map([[nameOf(key), row.needs]]))
  await endWrite(tx, write, { by: by.writer, decision: steps[0]?.decision ?? 'drafts', entries: 1, note: '' })
  for (const { audit, digestAfter } of steps) await record(env, tx, by.doer, audit, { entry: nameOf(key), digest: audit === 'company_map.entry_brought_back' ? null : row.digest, digestAfter, version: null })
}

const withProposals = ({ proposals: _proposals, ...entry }: CompanyEntry, proposals: CompanyEntry['proposals']): CompanyEntry => (proposals && proposals.length > 0 ? { ...entry, proposals } : entry)

/** What the code said before does not wait beside what it says now, an entry that it gave up stays, and one that it took out by itself is there again. Null: there is nothing of it. */
function before(row: MapRow, digest: string): { next: NewRow; steps: Parameters<typeof write>[6] } | null {
  const said = saidIn(row)
  const { removed, leaving, ...rest } = bare(row)
  const waits = said && said.digest !== digest ? row.entry.proposals?.filter((one) => one.digest !== said.waits) : row.entry.proposals
  const isBack = removed !== undefined
  const stays = leaving?.by === null
  if (!isBack && !stays && waits?.length === row.entry.proposals?.length) return null
  return {
    next: { ...rest, ...(leaving && !stays && { leaving }), entry: withProposals(row.entry, waits), ...(isBack && { restart: true as const }) },
    steps: [
      ...(isBack ? [{ decision: 'bring_back' as const, audit: 'company_map.entry_brought_back' as const, digestAfter: row.digest }] : []),
      ...(stays ? [{ decision: 'keep' as const, audit: 'company_map.entry_kept' as const, digestAfter: row.digest }] : []),
    ],
  }
}

const fieldsOf = (mistakes: readonly FileMistake[]) => mistakes.slice(0, L.mistakes).map(({ field, message }) => ({ path: field === '' ? 'body.content' : `body.content.${field}`, message }))
const isOfCode = ({ removed }: MapRow): boolean => removed?.by.kind === 'program' && removed.by.name === FROM

/** What the code says about an entry now. Said again it changes nothing. */
export async function keep(env: MapEnv, tx: OrgTx, by: BringingIn, key: CompanyMapKey, sent: Record<string, unknown>): Promise<CompanyMapKept> {
  const head = await lockMap(tx)
  const read = readContent(key, withDays(sent))
  const found = await look(tx, { ...by, decider: null }, read, false)
  const [one] = found.filed
  if (one?.becomes === 'out') {
    if (!isOfCode(one.row!)) throw refused('taken_out', `Somebody took "${one.id}" out of the map. Only a person brings it back, on its page.`)
    if ((await countEntries(tx)) >= M.entries) throw mapIsFull()
    one.becomes = 'new'
  }
  if (one?.becomes === 'refused') throw refused('refused', `Somebody said no to exactly this text of "${one.id}". Say something else, or ask them on its page.`)
  // whoever says it again that was once approved means it
  if (one?.becomes === 'older') one.again = true
  const mistakes = [...read.mistakes, ...(await mistakesIn(found, read)).map(({ mistake }) => mistake)]
  if (!one || mistakes.length > 0) throw new ApiError('validation_failed', undefined, { details: fieldsOf(mistakes) })

  const viewer = await by.viewerNow(tx)
  const at = { kind: one.kind, id: one.id }
  const first = one.row && found.whole.own.has(one.row) ? before(one.row, one.digest) : null
  if (first) await write(env, tx, head, by, one.row!, first.next, first.steps)
  if (first || coming(found).length > 0) {
    const { drafted } = await putFinds(env, tx, by.doer, viewer, { from: FROM, finds: [findOf(one)], writer: by.writer, named: true })
    if (drafted.added + drafted.updated + drafted.proposed + drafted.unchanged !== 1) throw new Error(`${nameOf(at)} did not come in`)
  }
  const row = (await readEntry(tx, at))!
  // of an entry with parts that are not for them nobody says what it is
  if (one.row === undefined || found.whole.own.has(one.row)) {
    if (saidIn(row)?.digest !== one.digest || first || coming(found).length > 0) {
      await writeAbout(tx, [{ ...bare(row), inCode: { content: one.content, digest: one.digest, waits: await textDigest(contentText(one.content)), at: new Date(Math.max(env.now(), row.updatedAt.getTime())).toISOString() } }])
    }
  }
  return keptOne(tx, viewer, at)
}

/** The code has no such file any more. What nobody approved and no person wrote is out. What counts goes on until a person takes it out, and what a person writes is theirs. */
export async function leave(env: MapEnv, tx: OrgTx, by: BringingIn, key: CompanyMapKey): Promise<{ waits: boolean }> {
  const head = await lockMap(tx)
  const viewer = await by.viewerNow(tx)
  const open = await openSources(tx, viewer)
  if ((await keptOnes(tx, viewer, open, [key])).length === 0) throw new ApiError('not_found')
  const row = await readEntry(tx, key, open)
  if (!row || (await withoutClosedParts(tx, open, 'entries', [row.entry]))[0]!.more) throw refused('more', 'There is more in this entry than you may see. Somebody who may ask all of its sources has to take it out.')
  const at = new Date(env.now()).toISOString()
  const own = saidIn(row)?.waits
  const proposals = row.entry.proposals?.filter(({ digest }) => digest !== own)
  const gone = { ...bare(row), entry: withProposals(row.entry, proposals), inCode: { at, gone: true as const } }
  if (isApproved(row)) {
    await write(env, tx, head, by, row, { ...gone, leaving: row.leaving ?? { by: null, at, note: '' } }, [{ decision: 'want_out', audit: 'company_map.entry_wanted_out', digestAfter: row.digest }])
    return { waits: true }
  }
  // what another program wrote, or a person, is theirs
  if (row.entry.writtenBy.kind === 'program' && row.entry.writtenBy.name === FROM) {
    await write(env, tx, head, by, row, { ...gone, removed: { at, by: { kind: 'program', name: FROM } }, restart: true }, [{ decision: 'take_out', audit: 'company_map.entry_taken_out', digestAfter: null }])
    return { waits: false }
  }
  if (proposals?.length !== row.entry.proposals?.length) await write(env, tx, head, by, row, gone, [{ decision: 'turn_down', audit: 'company_map.proposal_turned_down', digestAfter: row.digest }])
  else await writeAbout(tx, [gone])
  return { waits: false }
}
