/**
 * The terms of a spec project (DSI-4, docs/specs/terms.md): one word for one thing. Rows of `spec_terms` (migration
 * 0151): `project_id` set for a project's term, null for the organisation's list, which is the base of every
 * project's. A project's own row of a word (in the same language) replaces the organisation's there.
 *
 * - Who: every project member reads the project's terms with the organisation's (`specs.document.read`); who may edit
 *   the project's documents adds, changes, agrees and deletes the project's (`specs.document.edit`). Every
 *   organisation member reads the organisation's list (`org.read`); owners and admins change it (`org.update`).
 * - What uses them ({@link usableTerms}: agreed terms only, none while the switch `specs.terms` is off): the checks
 *   (`checks/handlers.ts`; the web app's own run reads the list), the prompts of chats and Draft and Refine jobs (the
 *   ones that occur in what the prompt is about, at most 50) and the export (`glossary.md`).
 * - The agent proposes terms ({@link proposeTerms}, the chat's `propose_terms`): rows in state `proposed`, which nothing
 *   uses until a person agrees.
 * - {@link termMeanings} reads the Terminology sections of the project's documents and lists each word with every
 *   meaning it is given, those with more than one first, for a person to decide.
 * - A term whose meaning was taken over into the company map shows the words of its entry, and is changed there
 *   ({@link onTheMap}, CMP-6, docs/cloud/company-map-notes.md); its own words stay in the row. Nothing of it while
 *   `cloud.company_map` is off.
 * - Each change is recorded: a project's with `recordSpecsEvent` (`specs.term.*`), the organisation's in the audit log
 *   (`specs.org_term.*`). Ids, the language, the state and counts only, never a word or a meaning.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import {
  SPEC_TERM_LIMITS,
  type CreateSpecTermBody,
  type OnCompanyMap,
  type SPECS_TERM_ROUTES,
  type SpecTerm,
  type SpecTermLanguage,
  type SpecTermMeaning,
  type SpecTermMeanings,
  type SpecTermState,
  type UpdateSpecTermBody,
} from '@nexgile/platform-client'
import { DEFAULT_SPEC_LANGUAGE } from '@nexgile/spec-model/ears-languages'
import { compareWords, effectiveTerms, meaningKey, TERMINOLOGY_HEADING_NAMES, TERMINOLOGY_WHOLE_HEADINGS, terminologyEntries, TERM_LANGUAGES, termKey, termLanguageOf, termsUsedIn, type Term } from '@nexgile/spec-model/terms'
import { authorize, orgScope } from '../authz/authorize.ts'
import { memberNow } from '../authz/own-roles.ts'
import { type AskedFor, meaningForAgents, termsOnMap, textNow, textToKeep } from '../company-map/notes/shown.ts'
import { COMPANY_MAP_FLAG } from '../company-map/flag.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { besideMap, otherwise } from './map-words/beside.ts'
import { guestsSeeTheMap } from './map-words/settings.ts'
import { wordsForPrompt } from './map-words/words.ts'
import { getProject, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { projectWritingStandard } from './templates.ts'

export const TERMS_FLAG = 'specs.terms'

/** Reading every Terminology section of a project is more work than a list: 30 times a minute a person. */
export const TERM_MEANING_READS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

export interface TermRow {
  id: string
  projectId: string | null
  term: string
  termKey: string
  meaning: string
  allowed: string[]
  avoid: string[]
  exceptions: string[]
  codeName: string | null
  language: SpecTermLanguage
  state: SpecTermState
  source: 'person' | 'agent'
  ownerUserId: string | null
  ownerName: string | null
  revision: number
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
  /** CMP-6: what became of it in the company map, where it was asked for somebody. */
  map?: OnCompanyMap
}

const COLUMNS = (tx: OrgTx) =>
  tx.fragment`t.id, t.project_id as "projectId", t.term, t.term_key as "termKey", t.meaning, t.allowed, t.avoid, t.exceptions,
    t.code_name as "codeName", t.language, t.state, t.source, t.owner_user_id as "ownerUserId",
    (select u.display_name from users u where u.id = t.owner_user_id) as "ownerName",
    t.revision, t.updated_by as "updatedBy", t.created_at as "createdAt", t.updated_at as "updatedAt"`

export function termJson(r: TermRow): SpecTerm {
  return {
    id: r.id,
    scope: r.projectId === null ? 'organisation' : 'project',
    term: r.term,
    meaning: textNow(r.meaning, r.map, SPEC_TERM_LIMITS.meaningChars),
    allowed: r.allowed,
    avoid: r.avoid,
    exceptions: r.exceptions,
    codeName: r.codeName,
    language: r.language,
    state: r.state,
    source: r.source,
    ownerUserId: r.ownerUserId,
    ownerName: r.ownerName === null ? null : r.ownerName.slice(0, 200),
    revision: r.revision,
    updatedBy: r.updatedBy,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    ...(r.map && { map: r.map }),
  }
}

const byWord = (a: TermRow, b: TermRow) => compareWords(a.term, b.term) || compareWords(a.language, b.language)

/** The project's terms and the organisation's (`projectId` null: the organisation's alone), each list by its words. */
export async function listTerms(tx: OrgTx, projectId: string | null): Promise<TermRow[]> {
  const rows =
    projectId === null
      ? await tx.named('specs.terms.org_list')<TermRow>`select ${COLUMNS(tx)} from spec_terms t where t.org_id = ${tx.orgId} and t.project_id is null`
      : await tx.named('specs.terms.list')<TermRow>`
          select ${COLUMNS(tx)} from spec_terms t where t.org_id = ${tx.orgId} and (t.project_id = ${projectId} or t.project_id is null)`
  return [...rows.filter((r) => r.projectId !== null).sort(byWord), ...rows.filter((r) => r.projectId === null).sort(byWord)]
}

/** The terms with what the company map says of each, for whoever asks. */
export async function onTheMap(tx: OrgTx, asked: AskedFor, rows: readonly TermRow[]): Promise<TermRow[]> {
  const map = await termsOnMap(tx, asked, asked.isOn ? rows.map(({ id }) => id) : [])
  // one that belongs to no entry may still have the same word (USE-5). For many readers at once nobody can say it
  const standing = asked.isOn ? (asked.standing ?? (asked.userId === null ? null : await memberNow(tx, asked.userId))) : null
  const beside = standing ? await besideMap(tx, { userId: asked.userId, standing, isPerson: false }, asked.now, rows.filter(({ id }) => !map.has(id))) : new Map<string, OnCompanyMap>()
  return rows.map((row) => {
    const says = map.get(row.id) ?? beside.get(row.id)
    if (!says) return row
    const by = says.state === 'differs' && says.text !== null ? otherwise(row.meaning, says.text) : null
    return { ...row, map: by === null ? says : { ...says, by } }
  })
}
export const askedFor = (ctx: Pick<SpecsContext, 'now' | 'mapIsOn'>, orgId: string, userId: string): AskedFor => ({ isOn: ctx.mapIsOn?.(orgId) ?? false, userId, now: ctx.now() })

/** A term as the checks and the prompts read it. */
export const asTerm = (r: TermRow): Term => ({ id: r.id, term: r.term, meaning: textNow(r.meaning, r.map, SPEC_TERM_LIMITS.meaningChars), allowed: r.allowed, avoid: r.avoid, exceptions: r.exceptions, codeName: r.codeName, language: r.language, ...(r.map && (r.map.state === 'taken_over' || r.map.state === 'same') && r.map.entry !== null && { entry: r.map.entry }) })

export interface TermsEnv {
  flagEnabled: (key: typeof TERMS_FLAG | typeof COMPANY_MAP_FLAG, ctx: { orgId: string; userId?: string }) => boolean
  /** The service clock. Left out: today. */
  now?: () => number
}

/** The project's own words that count: agreed, its own before the organisation's; none while the switch is off. Without a look at the company map. */
export async function agreedTerms(tx: OrgTx, env: TermsEnv, projectId: string, userId?: string): Promise<TermRow[]> {
  if (!env.flagEnabled(TERMS_FLAG, { orgId: tx.orgId, ...(userId ? { userId } : {}) })) return []
  const rows = (await listTerms(tx, projectId)).filter((r) => r.state === 'agreed')
  return effectiveTerms(
    rows.filter((r) => r.projectId === null),
    rows.filter((r) => r.projectId !== null),
  )
}
const countingTerms = async (tx: OrgTx, env: TermsEnv, projectId: string, userId?: string): Promise<TermRow[]> =>
  onTheMap(tx, { isOn: env.flagEnabled(COMPANY_MAP_FLAG, { orgId: tx.orgId }), userId: userId ?? null, now: (env.now ?? Date.now)() }, await agreedTerms(tx, env, projectId, userId))

/** What an agent reads as the meaning: also that the company map says something else, as long as nobody has decided which of the two is right. */
export const agentMeaning = (r: TermRow): string => (r.map && r.map.state !== 'taken_over' ? meaningForAgents(r.meaning, r.map) : textNow(r.meaning, r.map, SPEC_TERM_LIMITS.meaningChars))

/** The terms that count in a project now: agreed, its own before the organisation's; none while the switch is off. */
export const usableTerms = async (tx: OrgTx, env: TermsEnv, projectId: string, userId?: string): Promise<Term[]> => (await countingTerms(tx, env, projectId, userId)).map(asTerm)

/** Characters of the texts a prompt's terms are looked for in, the first texts first: more is not read for them. */
const PROMPT_TERMS_READ_CHARS = 1_000_000

/** What a prompt is about: its texts, and the document or spec whose features count too. */
export interface PromptTermsOf {
  projectId: string
  userId?: string
  specId?: string | null
  documentId?: string | null
  texts: readonly string[]
}

/**
 * The project's agreed terms that a prompt carries: those that occur in its texts, or in the features the spec changes
 * (`spec_feature_links`), the most used first, at most `TERM_LIMITS.promptTerms`. None while the switch is off. Behind them the entries of the company map that occur there (USE-5),
 * as far as the person for whom the agent works may see them: a project that defines a word itself goes by its own.
 */
export async function promptTerms(tx: OrgTx, env: TermsEnv, about: PromptTermsOf): Promise<Term[]> {
  const terms = (await countingTerms(tx, env, about.projectId, about.userId)).map((r) => ({ ...asTerm(r), meaning: agentMeaning(r) }))
  const mapIsOn = env.flagEnabled(COMPANY_MAP_FLAG, { orgId: tx.orgId })
  if (terms.length === 0 && !mapIsOn) return []
  const features =
    about.specId || about.documentId
      ? await tx.named('specs.terms.prompt_features')<{ markdown: string }>`
          select f.markdown from spec_feature_links l
          join spec_documents f on f.org_id = l.org_id and f.id = l.document_id and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null
          where l.org_id = ${tx.orgId} and l.project_id = ${about.projectId}
            and l.spec_id = coalesce(${about.specId ?? null}::uuid, (select d.spec_id from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${about.documentId ?? null}::uuid))
          order by l.created_at, l.document_id limit 20`
      : []
  let room = PROMPT_TERMS_READ_CHARS
  const texts = [...about.texts, ...features.map((f) => f.markdown)].flatMap((text) => {
    if (room <= 0) return []
    const read = text.slice(0, room)
    room -= read.length
    return [read]
  })
  if (!mapIsOn) return termsUsedIn(texts, terms)
  const { language } = await projectWritingStandard(tx, about.projectId)
  const ofMap = await wordsForPrompt(tx, about.userId, (env.now ?? Date.now)(), TERM_LANGUAGES.find((one) => one === language) ?? 'en', terms, texts)
  return [...termsUsedIn(texts, terms), ...ofMap]
}

/** Every text in what a chat's prompt was given (a context, references): for {@link promptTerms} to look in. */
export function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (value === null || typeof value !== 'object' || value instanceof Date) return []
  return Object.values(value).flatMap(textsIn)
}

// ---- changes ----

/** The words of a list as they are stored: trimmed, once each, without the term's own word where that says nothing. */
function wordsOf(words: readonly string[], without: ReadonlySet<string> = new Set()): string[] {
  const seen = new Set(without)
  return words.flatMap((w) => {
    const word = w.normalize('NFC').replace(/\s+/g, ' ').trim()
    const key = termKey(word)
    return key === '' || seen.has(key) ? [] : (seen.add(key), [word])
  })
}

interface TermValues {
  term: string
  key: string
  meaning: string
  allowed: string[]
  avoid: string[]
  exceptions: string[]
  codeName: string | null
  language: SpecTermLanguage
  state: SpecTermState
  ownerUserId: string | null
}

/** The language a project's documents are written in; the organisation's own list has no such choice. */
const listLanguage = async (tx: OrgTx, projectId: string | null): Promise<SpecTermLanguage> => (projectId === null ? DEFAULT_SPEC_LANGUAGE : (await projectWritingStandard(tx, projectId)).language)

/** What is stored of a body. 400 when a word is both right and not to be used. */
function valuesOf(body: Omit<CreateSpecTermBody, 'language'>, language: SpecTermLanguage): TermValues {
  const term = body.term.normalize('NFC').replace(/\s+/g, ' ').trim()
  const key = termKey(term)
  const allowed = wordsOf(body.allowed, new Set([key]))
  const right = new Set([key, ...allowed.map(termKey)])
  const avoid = wordsOf(body.avoid)
  const both = avoid.findIndex((w) => right.has(termKey(w)))
  if (both >= 0) {
    throw new ApiError('validation_failed', 'A word cannot be both right and not to be used.', {
      details: [{ path: `avoid.${both}`, code: 'custom', message: 'is the term itself or one of its other words' }],
    })
  }
  return {
    term,
    key,
    meaning: body.meaning.normalize('NFC').replace(/\r\n?/g, '\n').trim(),
    allowed,
    avoid,
    exceptions: wordsOf(body.exceptions),
    codeName: body.codeName,
    language,
    state: body.state,
    ownerUserId: body.ownerUserId,
  }
}

const textArray = (words: readonly string[]) => `{${words.map((w) => `"${w.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`

const wordTaken = (termId: string | null) => new ApiError('name_taken', 'The list already has this word in this language.', { details: { reason: 'term_taken', termId } })

async function requireMember(tx: OrgTx, userId: string | null): Promise<void> {
  if (userId === null) return
  const [row] = await tx.named('specs.terms.owner_member')<{ ok: number }>`select 1 as ok from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  if (!row) throw new ApiError('validation_failed', 'The person to ask is not a member of the organisation.', { details: [{ path: 'ownerUserId', code: 'custom', message: 'is not a member of the organisation' }] })
}

/** Locks what a list's count and words depend on: the project, or (for the organisation's list) its own lock. */
export async function lockList(tx: OrgTx, projectId: string | null): Promise<void> {
  if (projectId !== null) {
    if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
    return
  }
  await tx.named('specs.terms.org_lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_terms:${tx.orgId}`}, 0))`
}

export async function termById(tx: OrgTx, projectId: string | null, termId: string): Promise<TermRow | null> {
  const [row] =
    projectId === null
      ? await tx.named('specs.terms.org_get')<TermRow>`select ${COLUMNS(tx)} from spec_terms t where t.org_id = ${tx.orgId} and t.project_id is null and t.id = ${termId} for update of t`
      : await tx.named('specs.terms.get')<TermRow>`select ${COLUMNS(tx)} from spec_terms t where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.id = ${termId} for update of t`
  return row ?? null
}

async function idByWord(tx: OrgTx, projectId: string | null, language: SpecTermLanguage, key: string): Promise<string | null> {
  const [row] = await tx.named('specs.terms.by_word')<{ id: string }>`
    select id from spec_terms where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid and language = ${language} and term_key = ${key}`
  return row?.id ?? null
}

async function countOf(tx: OrgTx, projectId: string | null): Promise<number> {
  const [row] = await tx.named('specs.terms.count')<{ n: number }>`select count(*)::int as n from spec_terms where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid`
  return row?.n ?? 0
}

async function insertTerm(tx: OrgTx, actor: SpecsChangeActor, projectId: string | null, v: TermValues, at: Date): Promise<TermRow | null> {
  const id = Bun.randomUUIDv7()
  const [row] = await tx.named('specs.terms.insert')<{ id: string }>`
    insert into spec_terms (id, org_id, project_id, term, term_key, language, meaning, allowed, avoid, exceptions, code_name, state, source, owner_user_id, created_by, updated_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${v.term}, ${v.key}, ${v.language}, ${v.meaning}, ${textArray(v.allowed)}::text[], ${textArray(v.avoid)}::text[], ${textArray(v.exceptions)}::text[],
      ${v.codeName}, ${v.state}, ${actor.source === 'agent' ? 'agent' : 'person'}, ${v.ownerUserId}, ${actor.userId}, ${actor.userId}, ${at}, ${at})
    on conflict do nothing returning id`
  return row ? termById(tx, projectId, row.id) : null
}

type TermVerb = 'created' | 'updated' | 'deleted'

/** The record of one change: a project's activity and audit entry, or the organisation's audit entry. */
export async function recordTermChange(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, verb: TermVerb, row: Pick<TermRow, 'id' | 'projectId' | 'language' | 'state'> & { term?: string }, fields?: TermField[]): Promise<void> {
  if (row.projectId !== null) {
    const base = { projectId: row.projectId, objectType: 'spec_term', objectId: row.id, ...eventActor(actor), meta: actor.meta }
    const data = { project_id: row.projectId, language: row.language, state: row.state }
    if (verb === 'updated') await recordSpecsEvent(tx, ctx, { ...base, verb: 'specs.term.updated', data: { ...data, fields: fields ?? [] } })
    else if (verb === 'created') await recordSpecsEvent(tx, ctx, { ...base, verb: 'specs.term.created', data })
    else await recordSpecsEvent(tx, ctx, { ...base, verb: 'specs.term.deleted', data, objectName: row.term })
    return
  }
  const entry = {
    orgId: tx.orgId,
    actor: { type: 'user' as const, id: actor.userId },
    target: { type: 'spec_term' as const, id: row.id },
    outcome: 'success' as const,
    requestId: actor.meta?.requestId ?? null,
    ip: actor.meta?.ip ?? null,
    userAgent: actor.meta?.userAgent ?? null,
  }
  const details = { language: row.language, state: row.state }
  if (verb === 'updated') await ctx.audit.record({ ...entry, action: 'specs.org_term.updated', details: { ...details, fields: fields ?? [] } }, tx)
  else await ctx.audit.record({ ...entry, action: verb === 'created' ? 'specs.org_term.created' : 'specs.org_term.deleted', details }, tx)
}

function requireRoom(ctx: SpecsContext, projectId: string | null, count: number): void {
  const max = SPEC_TERM_LIMITS.perList
  if (count < max) return
  const limit = projectId === null ? 'terms_per_org' : 'terms_per_project'
  ctx.onLimit?.(limit)
  throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
}

/** Add a term to a project's list, or to the organisation's (`projectId` null). 409 `name_taken`; 422 `limit_reached`. */
export async function createTerm(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string | null, body: CreateSpecTermBody): Promise<SpecTerm> {
  const values = valuesOf(body, body.language ?? termLanguageOf(body.meaning, await listLanguage(tx, projectId)))
  await lockList(tx, projectId)
  await requireMember(tx, values.ownerUserId)
  const taken = await idByWord(tx, projectId, values.language, values.key)
  if (taken) throw wordTaken(taken)
  requireRoom(ctx, projectId, await countOf(tx, projectId))
  const at = new Date(ctx.now())
  const row = await insertTerm(tx, actor, projectId, values, at)
  if (!row) throw wordTaken(null)
  await recordTermChange(tx, ctx, actor, 'created', row)
  if (projectId !== null) await touchProject(tx, projectId, at)
  return termJson(row)
}

const TERM_FIELDS = ['term', 'meaning', 'allowed', 'avoid', 'exceptions', 'code_name', 'language', 'state', 'owner'] as const
type TermField = (typeof TERM_FIELDS)[number]

function changedFields(row: TermRow, v: TermValues): TermField[] {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((w, i) => w === b[i])
  const differs: Record<TermField, boolean> = {
    term: row.term !== v.term,
    meaning: row.meaning !== v.meaning,
    allowed: !same(row.allowed, v.allowed),
    avoid: !same(row.avoid, v.avoid),
    exceptions: !same(row.exceptions, v.exceptions),
    code_name: row.codeName !== v.codeName,
    language: row.language !== v.language,
    state: row.state !== v.state,
    owner: row.ownerUserId !== v.ownerUserId,
  }
  return TERM_FIELDS.filter((f) => differs[f])
}

/**
 * Save a term. 409 `stale_revision` when it changed since `body.revision` (nothing is written), 409 `name_taken` for a
 * word another term of the list has, 404 for one that is gone. A save that changes nothing writes and records nothing.
 */
export async function updateTerm(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string | null, termId: string, body: UpdateSpecTermBody): Promise<SpecTerm> {
  const values = valuesOf(body, body.language)
  await lockList(tx, projectId)
  const stored = await termById(tx, projectId, termId)
  if (!stored) throw new ApiError('not_found')
  const asked = askedFor(ctx, tx.orgId, actor.userId)
  const [row] = (await onTheMap(tx, asked, [stored])) as [TermRow]
  const shown = textNow(row.meaning, row.map, SPEC_TERM_LIMITS.meaningChars)
  const fields = changedFields(values.meaning === shown ? { ...row, meaning: shown } : row, values)
  if (fields.length === 0) return termJson(row)
  if (row.revision !== body.revision) throw new ApiError('stale_revision', 'Somebody changed this term since you opened it: look at it again, then save.', { details: { revision: row.revision } })
  values.meaning = textToKeep(row.meaning, row.map, values.meaning, SPEC_TERM_LIMITS.meaningChars)
  if (fields.includes('owner')) await requireMember(tx, values.ownerUserId)
  const at = new Date(ctx.now())
  try {
    await tx.named('specs.terms.update')`
      update spec_terms set term = ${values.term}, term_key = ${values.key}, language = ${values.language}, meaning = ${values.meaning},
        allowed = ${textArray(values.allowed)}::text[], avoid = ${textArray(values.avoid)}::text[], exceptions = ${textArray(values.exceptions)}::text[],
        code_name = ${values.codeName}, state = ${values.state}, owner_user_id = ${values.ownerUserId}, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${termId}`
  } catch (err) {
    // 23505: another term of the list has the word in this language
    if (sqlState(err) === '23505') throw wordTaken(null)
    throw err
  }
  await recordTermChange(tx, ctx, actor, 'updated', { id: termId, projectId, language: values.language, state: values.state }, fields)
  if (projectId !== null) await touchProject(tx, projectId, at)
  return termJson((await onTheMap(tx, asked, [(await termById(tx, projectId, termId))!]))[0]!)
}

/** Delete a term. 404 for one that is gone. A word of the organisation's that the project defined counts again there. */
export async function deleteTerm(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string | null, termId: string): Promise<void> {
  await lockList(tx, projectId)
  const row = await termById(tx, projectId, termId)
  if (!row) throw new ApiError('not_found')
  await tx.named('specs.terms.delete')`delete from spec_terms where org_id = ${tx.orgId} and id = ${termId}`
  await recordTermChange(tx, ctx, actor, 'deleted', row)
  if (projectId !== null) await touchProject(tx, projectId, new Date(ctx.now()))
}

export interface ProposedTerm {
  term: string
  /** `added`: proposed now; `exists`: the project's or the organisation's list has the word; `full`: no room; `several`: names more than one thing. */
  result: 'added' | 'exists' | 'full' | 'several'
  termId: string | null
}

/**
 * "AUTN, RAND, XRES" or "OP / OPc", as a Terminology section may define a few words in one line. No document writes them so in a
 * sentence: as one term, a reader would never see a meaning. "HSS (home subscriber server, 4G)" is one thing.
 */
const SEVERAL_THINGS = /[,;،、，；]|\s\/\s/u
const namesSeveral = (term: string): boolean => SEVERAL_THINGS.test(term.replace(/\([^()]*\)/g, ''))

/**
 * Terms the agent proposes to a project (state `proposed`: nothing uses them until a person agrees). A word that the
 * project's or the organisation's list already has (in that language, where the agent says one) is left as it is,
 * whatever meaning the agent gives, and one that names several things is not added: the agent proposes each of them.
 */
export async function proposeTerms(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, terms: readonly Omit<CreateSpecTermBody, 'state' | 'ownerUserId'>[]): Promise<ProposedTerm[]> {
  await lockList(tx, projectId)
  const language = await listLanguage(tx, projectId)
  const rows = await listTerms(tx, projectId)
  const listed = new Map(rows.map((r) => [`${r.language}\n${r.termKey}`, r]))
  let count = [...listed.values()].filter((r) => r.projectId !== null).length
  const at = new Date(ctx.now())
  const out: ProposedTerm[] = []
  for (const body of terms) {
    const values = valuesOf({ ...body, state: 'proposed', ownerUserId: null }, body.language ?? termLanguageOf(body.meaning, language))
    if (namesSeveral(values.term)) {
      out.push({ term: values.term, result: 'several', termId: null })
      continue
    }
    // without a language said it is the word that counts: it may be in the list in another one
    const known = listed.get(`${values.language}\n${values.key}`) ?? (body.language ? undefined : rows.find((r) => r.termKey === values.key))
    if (known) {
      out.push({ term: values.term, result: 'exists', termId: known.id })
      continue
    }
    const row = count < SPEC_TERM_LIMITS.perList ? await insertTerm(tx, actor, projectId, values, at) : null
    if (!row) {
      out.push({ term: values.term, result: 'full', termId: null })
      continue
    }
    count++
    listed.set(`${values.language}\n${values.key}`, row)
    await recordTermChange(tx, ctx, actor, 'created', row)
    out.push({ term: values.term, result: 'added', termId: row.id })
  }
  if (out.some((t) => t.result === 'added')) await touchProject(tx, projectId, at)
  return out
}

// ---- the words the documents define ----

/**
 * What `terminologyEntries` reads as the heading of such a section, for PostgreSQL to leave the other documents out. It is
 * made from the reader's own names: a list of its own once lacked the Chinese and Japanese ones, so a document whose
 * section is called 术语 was never read.
 */
const TERMINOLOGY_SECTION = String.raw`(?in)^ {0,3}#{1,6}[ \t]+[*_]*(` + TERMINOLOGY_HEADING_NAMES.join('|') + '|(?:' + TERMINOLOGY_WHOLE_HEADINGS.join('|') + String.raw`)[*_]*[ \t]*#*[ \t\r]*$)`

interface MeaningDocument {
  id: string
  kind: SpecTermMeaning['documents'][number]['kind']
  title: string
  specId: string | null
  specTitle: string | null
  specSlug: string | null
  name: string | null
  markdown: string
}

/**
 * The words the Terminology sections of the project's documents define, each with every meaning: two meanings that differ only in
 * capitals and marks are one. The words with more than one meaning (the list's counts) come first.
 */
export async function termMeanings(tx: OrgTx, projectId: string, asked: AskedFor): Promise<SpecTermMeanings> {
  const max = SPEC_TERM_LIMITS.meaningDocuments
  const ids = await tx.named('specs.terms.meaning_documents')<{ id: string }>`
    select d.id from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.kind not in ('knowledge', 'skill')
      and (d.spec_id is null or s.deleted_at is null) and d.markdown ~ ${TERMINOLOGY_SECTION}
    order by d.updated_at desc, d.id limit ${max + 1}`
  const wanted = ids.slice(0, max).map((r) => r.id)

  interface Word {
    word: string
    meanings: Map<string, SpecTermMeaning>
  }
  const words = new Map<string, Word>()
  // a few at a time: a document may hold 256 KB
  for (let at = 0; at < wanted.length; at += 25) {
    const documents = await tx.named('specs.terms.meaning_texts')<MeaningDocument>`
      select d.id, d.kind, d.title, d.spec_id as "specId", s.title as "specTitle", s.slug as "specSlug", d.name, d.markdown
      from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.id = any(${`{${wanted.slice(at, at + 25).join(',')}}`}::uuid[])
      order by d.updated_at desc, d.id`
    for (const d of documents) {
      for (const entry of terminologyEntries(d.markdown)) {
        const key = termKey(entry.term)
        let word = words.get(key)
        if (!word) words.set(key, (word = { word: entry.term, meanings: new Map() }))
        const sameAs = meaningKey(entry.meaning)
        let meaning = word.meanings.get(sameAs)
        if (!meaning) word.meanings.set(sameAs, (meaning = { meaning: entry.meaning.slice(0, 4_000), documents: [], moreDocuments: 0 }))
        if (meaning.documents.some((x) => x.documentId === d.id)) continue
        if (meaning.documents.length >= SPEC_TERM_LIMITS.documentsPerMeaning) meaning.moreDocuments++
        else meaning.documents.push({ documentId: d.id, kind: d.kind, title: d.title.slice(0, 500), specId: d.specId, specTitle: d.specTitle?.slice(0, 500) ?? null, specSlug: d.specSlug, name: d.name, line: entry.line })
      }
    }
  }

  const rows = await onTheMap(tx, asked, await listTerms(tx, projectId))
  const listed = new Map<string, TermRow>()
  for (const r of rows) if (!listed.has(r.termKey)) listed.set(r.termKey, r)
  const items = [...words].map(([key, w]) => {
    const term = listed.get(key)
    const said = new Set(w.meanings.keys())
    const meaning = term && textNow(term.meaning, term.map, SPEC_TERM_LIMITS.meaningChars)
    if (meaning) said.add(meaningKey(meaning))
    return { word: w.word.slice(0, SPEC_TERM_LIMITS.wordChars), termId: term?.id ?? null, differs: said.size > 1, meanings: [...w.meanings.values()].slice(0, SPEC_TERM_LIMITS.meaningsPerWord) }
  })
  items.sort((a, b) => Number(b.differs) - Number(a.differs) || compareWords(a.word, b.word))
  return { items: items.slice(0, SPEC_TERM_LIMITS.meaningWords), omitted: Math.max(0, items.length - SPEC_TERM_LIMITS.meaningWords), documents: wanted.length, moreDocuments: ids.length > max }
}

// ---- handlers ----

export function termHandlers(deps: AppDeps): Handlers<typeof SPECS_TERM_ROUTES> {
  const enabled = (orgId: string, userId: string) => deps.flags.isEnabled(TERMS_FLAG, { orgId, userId })
  const asks = (ctx: RequestContext, orgId: string): AskedFor => askedFor(specsContext(deps, ctx), orgId, actorOf(ctx).userId)
  const listed = async (ctx: RequestContext, orgId: string, projectId: string | null) => {
    const { tx } = orgScope(ctx)
    return { enabled: enabled(orgId, actorOf(ctx).userId), items: (await onTheMap(tx, asks(ctx, orgId), await listTerms(tx, projectId))).map(termJson) }
  }
  /** USE-5: whether the page of a document may ask for the words of the company map. */
  const hasMapWords = async (ctx: RequestContext, orgId: string, projectId: string): Promise<boolean> => {
    const { tx, projectGuest } = orgScope(ctx)
    if (!deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId, userId: actorOf(ctx).userId })) return false
    return projectGuest ? guestsSeeTheMap(tx, projectId) : (await authorize(ctx, 'company_map.read', { orgId })).allow
  }
  return {
    'specs.terms.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const list = await listed(ctx, params.orgId, params.projectId)
        return { ...list, ...(list.enabled && (await hasMapWords(ctx, params.orgId, params.projectId)) && { mapWords: true as const }) }
      },
    },

    'specs.terms.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const term = await createTerm(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        ctx.log.info('Term added', { event: 'specs.term.created', project_id: params.projectId, term_id: term.id })
        return term
      },
    },

    'specs.terms.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const term = await updateTerm(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.termId, body)
        ctx.log.info('Term saved', { event: 'specs.term.updated', project_id: params.projectId, term_id: term.id })
        return term
      },
    },

    'specs.terms.delete': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteTerm(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.termId)
        ctx.log.info('Term deleted', { event: 'specs.term.deleted', project_id: params.projectId, term_id: params.termId })
        return undefined
      },
    },

    'specs.terms.meanings': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: TERM_MEANING_READS,
      audit: null,
      async handle(ctx, { params }) {
        return termMeanings(orgScope(ctx).tx, params.projectId, asks(ctx, params.orgId))
      },
    },

    'specs.orgTerms.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return listed(ctx, params.orgId, null)
      },
    },

    'specs.orgTerms.create': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const term = await createTerm(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), null, body)
        ctx.log.info('Organisation term added', { event: 'specs.org_term.created', term_id: term.id })
        return term
      },
    },

    'specs.orgTerms.update': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const term = await updateTerm(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), null, params.termId, body)
        ctx.log.info('Organisation term saved', { event: 'specs.org_term.updated', term_id: term.id })
        return term
      },
    },

    'specs.orgTerms.delete': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteTerm(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), null, params.termId)
        ctx.log.info('Organisation term deleted', { event: 'specs.org_term.deleted', term_id: params.termId })
        return undefined
      },
    },
  }
}
