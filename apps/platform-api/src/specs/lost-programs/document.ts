/**
 * DBR-10 (#1021): the feature document of a program whose source is lost (docs/specs/lost-programs.md).
 *
 * Every rule is made from one thing that was seen on an accepted screen (`seenRules`), in words that claim no more, and has
 * that as its source, of the kind `observation`: so its state is `observed` (RUL-2). The document is made once. After that,
 * what is new comes as suggestions, one for each screen, and nothing that people wrote is touched. A rule that the document
 * had once does not come back by itself: somebody deleted it or turned it down.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, SUGGESTION_LIMITS } from '@nexgile/platform-client'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { programMarkdown, seenRules, withScreenRules, type RuleWithId, type SeenRule } from '@nexgile/spec-model/program-screens'
import { nextFreeSpecName, slugifySpecName } from '@nexgile/spec-model/spec-names'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { ApiError } from '../../http/errors.ts'
import { placeHunk, planSuggestions } from '../agent-jobs/block-diff.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { createProjectDoc, lockProject } from '../project-docs.ts'
import { insertSources, observationSource } from '../requirement-sources.ts'
import { allocateRuleIds } from '../rule-ids.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { createBlockSuggestion, type SuggestionsEnv } from '../suggestions.ts'
import { projectWritingStandard } from '../templates.ts'
import { record, refused, requireProgram } from './common.ts'
import * as store from './store.ts'
import type { ProgramRow, ScreenRow, TryRow } from './store.ts'

interface LiveDocument {
  id: string
  name: string
  title: string
  markdown: string
  approved: boolean
}

/** What one accepted screen gives. `written`: the document has it, or had it. */
export interface ScreenRules {
  screen: Pick<ScreenRow, 'id' | 'name'>
  rules: Array<SeenRule & { written: boolean }>
}

/** The rules of all accepted screens, and the document they belong to while it is there. */
export async function newRules(tx: OrgTx, program: ProgramRow, screens: readonly ScreenRow[], tries: ReadonlyMap<string, TryRow[]>): Promise<{ document: LiveDocument | null; rules: ScreenRules[] }> {
  const [document] = program.documentId
    ? await tx.named('specs.lost_programs.document_text')<LiveDocument>`
        select id, coalesce(name, 'feature') as name, title, markdown, lock = 'approved' as approved from spec_documents where org_id = ${tx.orgId} and id = ${program.documentId} and deleted_at is null`
    : []
  const { language } = await projectWritingStandard(tx, program.projectId)
  const written = document ? await store.writtenRules(tx, document.id) : new Set<string>()
  const rules = screens.flatMap((s): ScreenRules[] => {
    if (!s.accepted) return []
    const seen = seenRules(store.seenScreen(s, s.accepted, (tries.get(s.id) ?? []).filter((t) => t.accepted), []), language)
    return seen.length > 0 ? [{ screen: s, rules: seen.map((r) => ({ ...r, written: written.has(store.ruleOf(s.id, r.seen)) })) }] : []
  })
  return { document: document ?? null, rules }
}

export interface Written {
  documentId: string
  name: string
  created: boolean
  rules: number
}

/** What the suggestions of a document that is there already need after the transaction. */
interface ToSuggest {
  document: LiveDocument
  parts: Array<{ screen: ScreenRules['screen']; rules: RuleWithId[] }>
}

const nothingNew = () => refused('nothing_new', 'The document has everything that the accepted screens say.')
/** Sources of one document at most, and room for what people add themselves. */
const ROOM = REQUIREMENT_SOURCE_LIMITS.perDocument - 100

/** Reads what is new, numbers it, and makes the document where there is none. */
async function prepare(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string): Promise<{ made: Written } | { suggest: ToSuggest; program: ProgramRow }> {
  // the project first, as whoever starts a session of the program does: a new document takes it
  await lockProject(tx, projectId)
  const program = await requireProgram(tx, projectId, programId, true)
  const { document, rules } = await newRules(tx, program, await store.screensOf(tx, programId), await store.triesOf(tx, programId))
  if (document?.approved) throw refused('document_locked', 'The document is approved: open it for editing again first.')
  let room = ROOM - (document ? (await store.writtenRules(tx, document.id)).size : 0)
  const fresh = rules.flatMap((s) => {
    const left = s.rules.filter((r) => !r.written).slice(0, Math.max(0, room))
    room -= left.length
    return left.length > 0 ? [{ screen: s.screen, rules: left }] : []
  })
  const count = fresh.reduce((n, s) => n + s.rules.length, 0)
  if (count === 0) throw nothingNew()
  const title = document?.title ?? program.name
  const ids = await allocateRuleIds(tx, { projectId, title, documentId: document?.id ?? null }, document ? ruleIdsOf(document.markdown) : [], count)
  const parts = fresh.map((s) => ({ screen: s.screen, rules: s.rules.map((r): RuleWithId => ({ id: ids.shift()!, text: r.text, seen: r.seen })) }))
  if (document) return { suggest: { document, parts }, program }

  const { language } = await projectWritingStandard(tx, projectId)
  const names = new Set((await tx.named('specs.lost_programs.names')<{ name: string }>`select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null`).map((r) => r.name))
  const name = nextFreeSpecName(slugifySpecName(program.name) || 'program', (n) => names.has(n))
  const markdown = programMarkdown(program.name, parts.map((p) => ({ name: p.screen.name, rules: p.rules })), language)
  const doc = await createProjectDoc(tx, ctx, actor, projectId, { kind: 'feature', name, title: program.name, markdown })
  await store.setDocument(tx, programId, doc.id)
  const at = new Date(ctx.now())
  await syncFeatureRules(tx, doc.id, at)
  const places = new Map(sourceAnchorsOf(markdown, 'feature').map((a) => [a.id, a]))
  const sources = parts.flatMap((p) =>
    p.rules.flatMap((r) => {
      const anchor = places.get(r.id)
      return anchor ? [{ anchor, checked: observationSource({ screenId: p.screen.id, program: program.name, screen: p.screen.name, seen: r.seen }), suggestionId: null }] : []
    }),
  )
  await insertSources(tx, actor, { id: doc.id, projectId }, sources, at)
  await record(tx, ctx, actor, program, 'specs.lost_program.document_written', { document_id: doc.id, created: true, rules: count })
  return { made: { documentId: doc.id, name, created: true, rules: count } }
}

/** Makes the document of a program, or suggests in it what the screens say since. */
export async function writeDocument(env: SuggestionsEnv, ctx: SpecsContext, actor: SpecsChangeActor & { userId: string }, orgId: string, projectId: string, programId: string): Promise<Written> {
  const prepared = await env.db.withOrg(orgId, (tx) => prepare(tx, ctx, actor, projectId, programId), { userId: actor.userId, name: 'specs.lost_programs.write' })
  if ('made' in prepared) return prepared.made
  const { suggest, program } = prepared
  const { document } = suggest
  const own = new Set<string>()
  let count = 0
  let stopped: ApiError | null = null
  for (const part of suggest.parts) {
    if (stopped) break
    const plan = planSuggestions({ base: document.markdown, reply: withScreenRules(document.markdown, part.screen.name, part.rules), kind: 'feature' })
    for (const planned of plan.suggestions) {
      const rules = part.rules.filter((r) => planned.markdown.includes(r.id))
      try {
        const result = await createBlockSuggestion(env, actor, orgId, document.id, {
          note: `Seen on a screen of ${program.name}: ${part.screen.name}`.slice(0, SUGGESTION_LIMITS.noteChars),
          sources: { items: rules.map((r) => ({ anchor: r.id, checked: observationSource({ screenId: part.screen.id, program: program.name, screen: part.screen.name, seen: r.seen }) })), strict: false },
          place: (doc) => {
            const at = placeHunk(doc, plan.baseKeys, planned.hunk, own)
            return at ? { ...at, markdown: planned.markdown } : null
          },
        })
        if ('skipped' in result) continue
        own.add(result.row.id)
        count += rules.length
      } catch (err) {
        if (!(err instanceof ApiError) || count === 0) throw err
        // what was written stays, and the rest is offered again
        stopped = err
        break
      }
    }
  }
  if (count === 0) throw refused('document_changed', 'Somebody changes the document just now: try again.')
  await env.db.withOrg(orgId, (tx) => record(tx, ctx, actor, program, 'specs.lost_program.document_written', { document_id: document.id, created: false, rules: count }), { userId: actor.userId, name: 'specs.lost_programs.written' })
  return { documentId: document.id, name: document.name, created: false, rules: count }
}
