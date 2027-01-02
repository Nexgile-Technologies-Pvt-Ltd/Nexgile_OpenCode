/**
 * `read_spec_document` (HND-01 step 4): a spec document's Markdown as SPC-02 keeps it (`spec_documents.markdown`:
 * accepted text only, a pending suggestion is a mark and not text, SPC-04), by id or by spec and kind, in pages of at
 * most 100,000 characters. Characters are JavaScript's (UTF-16 code units); a page never ends between the two halves
 * of a surrogate pair, so the pages joined are the document.
 *
 * IMP-3: the first page says which rules an open spec changes (`ruleStates`, and in words after the text). The
 * words are other documents' of the project, which whoever reaches this tool's answer may read: a share of one document
 * (EDT-7) does not open it here.
 *
 * RUL-2: the first page of a feature document also says how far its rules can be relied on (`ruleCertainty`): how many
 * were read in the code, and which were concluded, confirmed by a person, or have nothing to show.
 * TRC-2: the first page also says which places quote a file whose words changed since (`changedSources`), with the
 * words before and now of the files the person may read.
 * QAL-2: and at which places the code does something else today than the text says (`codeToday`), as far as the project knows.
 * DBR-2: and how many places rest on values of configuration tables (`tableValues`), with those that changed since.
 * SGN-6: and which of its requirements are those of another project, in which version (`sharedRequirements`).
 * SCP-14: and which goals its requirements serve, or which requirements serve the goals it has (`goals`).
 * DPH-6: and how complete they are, with the cases without an answer (`cases`).
 * #2547: and which days and amounts can be read in two ways (`twoWays`), here or in the source of a place.
 * IMP-11: and, before the text, that the feature is retired or will be (`retirement`).
 *
 * IMP-4: and, of an API contract, who calls its routes (`apiCallers`), as the view Callers shows it to this person.
 * DSI-1: a page of a contract that does not have all of it is followed by where the routes, and what the page refers to,
 * begin (`specs/contracts/places.ts`): some have 2 MB, more than a question has time and room for. The first page of one
 * that is longer than a page is short, unless the call names a `limit`.
 *
 * SCP-4: with `release`, the text is the one a frozen release or baseline of that name holds, also of a document that was
 * renamed, moved or deleted since (`specs.releases.document`, whose right `releases.read` applies). The answer names the
 * release and its moment; a name no release has answers `not_found` with the newest names there are.
 *
 * SCP-10: with `variant`, the text is the one that holds for it (`specs/variants/store.ts`), also of a release. Without it,
 * the first page of a text with marks says that it is for several, and which.
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_LEVEL_DOC_KINDS, type ProjectLevelDocKind } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { hasVariantMarks } from '@nexgile/spec-model/variant-view'
import type { z } from 'zod'
import { codeTodayText } from '@nexgile/shared/specs/agent-chat-prompt'
import { ApiError } from '../../http/errors.ts'
import { ruleCertaintyNote, ruleCertaintyText, ruleStatesNote, ruleStatesText } from '../../specs/feature-rules-agent.ts'
import { FEATURE_RULES_FLAG } from '../../specs/feature-rules.ts'
import { CONTRACT_FIRST_PAGE_CHARS, readContractPlaces } from '../../specs/contracts/places.ts'
import { codeTodayNotes } from '../../specs/code-today/agent.ts'
import { getDocument } from '../../specs/reads.ts'
import { tableValuesNote, tableValuesText } from '../../specs/config-tables/agent.ts'
import { framesNote, framesNoteText } from '../../specs/frames/agent.ts'
import { RULE_CERTAINTY_FLAG } from '../../specs/rule-certainty.ts'
import { API_CALLERS_FLAG, apiCallersNote, apiCallersText, apiReadEnv, readCallers } from '../../specs/api-callers/index.ts'
import { releasesActionsOn } from '../../specs/releases/authz.ts'
import { retirementNotes, retirementText } from '../../specs/retirement/agent.ts'
import { changedSourcesNote, changedSourcesText } from '../../specs/source-changes/note.ts'
import { GOALS_FLAG } from '../../specs/goals/flag.ts'
import { goalsNote, goalsText } from '../../specs/goals/note.ts'
import { sharedRequirementsNote, sharedRequirementsText } from '../../specs/shared-requirements/agent.ts'
import { configChangesShown, frameChangesShown, sharedChangesShown } from '../../specs/source-changes/switch.ts'
import { casesNote, casesText } from '../../specs/requirement-cases/note.ts'
import { FULL_DEPTH_FLAG } from '../../specs/full-depth.ts'
import { SCOPE_FLAG } from '../../specs/scope/flag.ts'
import { notNowNote, notNowText } from '../../specs/scope/not-now.ts'
import { coverageOn, withoutSourceNote, withoutSourceText } from '../../specs/source-coverage.ts'
import { sourceValuesOf } from '../../specs/requirement-sources.ts'
import { pendingSuggestionsNote, pendingSuggestionsText } from '../../specs/suggestions-note.ts'
import { projectWritingStandard } from '../../specs/templates.ts'
import { TWO_WAYS_FLAG, twoWaysNote, twoWaysText } from '../../specs/two-ways.ts'
import { VARIANTS_FLAG } from '../../specs/variants/flag.ts'
import { projectVariants } from '../../specs/variants/store.ts'
import { McpToolFailure } from '../errors.ts'
import { PROJECT_DOCUMENT_KINDS } from '../reads.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { allVariants, variantNamed, VARIANTS_OFF, variantsToolOn, variantText } from './variants.ts'
import { findInRelease } from './held-releases.ts'
import { authorizeAction, findOne, findVisibleDocument, findVisibleProject, findVisibleProjectDocument, findVisibleSpecDocument, inOrg, organisationsOf, requireScope } from './lookup.ts'

/** The page of `text` from `offset`, at most `limit` characters, never ending inside a surrogate pair. */
export function pageOf(text: string, offset: number, limit: number): { markdown: string; offset: number; total: number; truncated: boolean } {
  const total = text.length
  const start = Math.min(offset, total)
  let end = Math.min(start + limit, total)
  // a high surrogate as the page's last unit: its low half starts the next page instead
  if (end < total && end > start) {
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end -= 1
  }
  return { markdown: text.slice(start, end), offset: start, total, truncated: end < total }
}

interface HeldHit {
  id: string
  projectId: string
  projectKey: string
  versionId: string
  kind: string
  revision: number
  release: string
  frozenAt: Date
}

/**
 * SCP-4: the document as a frozen release of this name (whatever its case) holds it, in the transaction's organisation:
 * by its id, or by the spec (its id, or the name it had then or has now) and kind. Only of a project the person has a
 * role on: a document somebody shared with them opens nothing of the project's releases. Null for none;
 * `ambiguous_item` when releases of several projects have it.
 */
async function findHeldDocument(tx: OrgTx, userId: string, projectId: string | null, input: { document?: string; spec?: string; kind?: string; release: string }): Promise<HeldHit | null> {
  const rows = await tx.named('mcp.release_document')<HeldHit & { exact: boolean }>`
    select d.document_id as id, r.project_id as "projectId", p.key as "projectKey", d.version_id as "versionId", d.kind, d.revision::int as revision,
           r.name as release, r.frozen_at as "frozenAt", (d.document_id = ${input.document ?? null}::uuid or d.spec_slug = ${input.spec ?? null}) is true as exact
    from spec_releases r
    join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.archived_at is null
    join spec_release_documents d on d.org_id = r.org_id and d.release_id = r.id
    where r.org_id = ${tx.orgId} and r.state = 'frozen' and r.deleted_at is null and lower(r.name) = lower(${input.release})
      and (${projectId}::uuid is null or r.project_id = ${projectId}::uuid)
      and (d.document_id = ${input.document ?? null}::uuid
        or (d.kind = ${input.kind ?? null} and ((d.spec_id is null and d.name = ${input.spec ?? null}) or d.spec_slug = ${input.spec ?? null} or d.spec_id::text = ${input.spec ?? null}
          or d.spec_id in (select s.id from specs s where s.org_id = r.org_id and s.project_id = r.project_id and s.deleted_at is null and s.slug = ${input.spec ?? null}))))
    order by exact desc, p.key
    limit 20`
  const visible: typeof rows = []
  for (const r of rows) if (await releasesActionsOn(tx, userId, r.projectId)) visible.push(r)
  // the name the spec had then comes before another spec's name of today
  const best = visible.filter((r) => r.exact === visible[0]!.exact)
  if (best.length > 1) {
    const keys = [...new Set(best.map((r) => r.projectKey))]
    throw new McpToolFailure('ambiguous_item', `The release ${input.release} of more than one project (${keys.join(', ')}) holds it: pass project.`, { projects: keys })
  }
  return best[0] ?? null
}

/** IMP-4: who calls the API of a contract; null while nobody looked, and when it cannot be worked out now. */
async function callersOf(deps: McpToolDeps, orgId: string, userId: string, documentId: string) {
  try {
    return apiCallersNote(await readCallers(apiReadEnv(deps.app), orgId, userId, documentId, false))
  } catch (err) {
    // the text is what was asked for: a contract that takes too long to read is still answered
    if (err instanceof ApiError) return null
    throw err
  }
}

/** Whether documents of this kind belong to a project and to none of its specs: `spec` holds the name of one then. */
const isProjectKind = (kind: string | undefined): kind is ProjectLevelDocKind => (PROJECT_LEVEL_DOC_KINDS as readonly (string | undefined)[]).includes(kind)

/** Whether `list_spec_documents` lists the project's documents of this kind. */
const isListedKind = (kind: string | undefined): boolean => (PROJECT_DOCUMENT_KINDS as readonly (string | undefined)[]).includes(kind)

type Input = z.infer<(typeof SPECS_MCP_TOOLS)['read_spec_document']['input']>
type Output = z.infer<(typeof SPECS_MCP_TOOLS)['read_spec_document']['output']>

function answerOf(about: Omit<Output, 'markdown' | 'offset' | 'total' | 'truncated'>, markdown: string, input: Pick<Input, 'offset' | 'limit'>): { result: Output; text: string } {
  const isStartOfLong = about.kind === 'contract' && !input.offset && markdown.length > SPECS_MCP_LIMITS.documentPageChars
  const page = pageOf(markdown, input.offset ?? 0, input.limit ?? (isStartOfLong ? CONTRACT_FIRST_PAGE_CHARS : SPECS_MCP_LIMITS.documentPageChars))
  const next = page.offset + page.markdown.length
  const text = page.truncated ? `${page.markdown}\n\n_(${page.total - next} more characters: call again with offset ${next}.)_` : page.markdown
  const from = about.release ? `_(As it was in the release ${JSON.stringify(about.release.name)}, frozen at ${about.release.frozenAt}. The document may read differently now.)_\n\n` : ''
  return { result: { ...about, ...page }, text: from + (text || '(The document is empty.)') }
}

/** DSI-1: after a page of a contract that does not have all of it; null for everything else. */
async function placesOf(result: Output, markdown: string): Promise<string | null> {
  return result.kind === 'contract' && result.markdown.length < result.total ? readContractPlaces(markdown, result) : null
}

/** SCP-10: the text for the variant the call names, or what to say of a text that is for several. `said` is null when there is nothing to say. */
async function forVariant(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, input: Input, doc: { projectId: string; kind: string; markdown: string }): Promise<{ markdown: string; about: Pick<Output, 'variant' | 'variants'>; said: string | null }> {
  const on = variantsToolOn(deps, ctx, tx.orgId)
  if (input.variant !== undefined && !on) throw new McpToolFailure('feature_disabled', VARIANTS_OFF, { flag: VARIANTS_FLAG })
  if (input.variant === undefined && (!on || input.offset || !hasVariantMarks(doc.markdown))) return { markdown: doc.markdown, about: {}, said: null }
  const { dimensions } = await projectVariants(tx, doc.projectId)
  if (input.variant === undefined) {
    if (dimensions.length === 0) return { markdown: doc.markdown, about: {}, said: null }
    const about = { variants: allVariants(dimensions) }
    return { markdown: doc.markdown, about, said: variantText(about, dimensions) }
  }
  const chosen = variantNamed(dimensions, input.variant)
  const { markdown, left, missing } = chosen.text(doc.markdown, doc.kind)
  const about = { variant: { codes: chosen.codes, name: chosen.name, leftOut: left, missing: missing.slice(0, SPECS_MCP_LIMITS.variantMissing).map((m) => ({ rule: m.rule.slice(0, 400), name: m.name.slice(0, 400) })) } }
  return { markdown, about, said: variantText(about, dimensions) }
}

/** SCP-4: `read_spec_document` with a release. */
async function readHeld(deps: McpToolDeps, input: Input & { release: string }, ctx: McpToolContext, orgs: McpOrganisation[], projectId: string | null, what: string): Promise<{ result: Output; text: string }> {
  const userId = ctx.principal.userId
  const { hit, org } = await findInRelease(deps, ctx, orgs, 'read_spec_document', `${what} in the release ${input.release}`, projectId, input, (tx) => findHeldDocument(tx, userId, projectId, input))
  const held = await inOrg(deps, ctx, org, 'read_spec_document', async (tx) => {
    const [row] = await tx.named('mcp.release_text')<{ markdown: string }>`select markdown from spec_document_versions where org_id = ${tx.orgId} and id = ${hit.versionId}`
    return row && forVariant(deps, ctx, tx, input, { ...hit, markdown: row.markdown })
  })
  if (!held) throw new McpToolFailure('not_found', `${what} was not found, or you cannot open it.`)
  const { result, text } = answerOf({ id: hit.id, kind: hit.kind as Output['kind'], revision: Math.max(1, hit.revision), release: { name: hit.release, frozenAt: hit.frozenAt.toISOString() }, ...held.about }, held.markdown, input)
  const places = await placesOf(result, held.markdown)
  return { result, text: [text, places, held.said].filter((part) => part !== null).join('\n\n') }
}

export const readSpecDocumentTool = defineSpecsTool('read_spec_document', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  let orgs = await organisationsOf(deps, ctx, input.organisation)
  let projectId: string | null = null
  if (input.document === undefined && input.project !== undefined) {
    const ref = input.project
    const project = await findOne(deps, ctx, orgs, 'read_spec_document', `The project ${ref}`, (tx) => findVisibleProject(deps, tx, ctx.actor, ref))
    orgs = [project.org]
    projectId = project.hit.id
  }
  const what = input.document !== undefined ? `The document ${input.document}` : isProjectKind(input.kind) ? `The ${input.kind.replace('_', ' ')} document ${input.spec}` : `The ${input.kind} document of the spec ${input.spec}`
  const { release } = input
  if (release !== undefined) return readHeld(deps, { ...input, release }, ctx, orgs, projectId, what)
  const found = await findOne(deps, ctx, orgs, 'read_spec_document', what, (tx) =>
    input.document !== undefined
      ? findVisibleDocument(deps, tx, ctx.actor, input.document)
      : isProjectKind(input.kind)
        ? findVisibleProjectDocument(deps, tx, ctx.actor, input.spec as string, input.kind, projectId)
        : findVisibleSpecDocument(deps, tx, ctx.actor, input.spec as string, input.kind as string, projectId),
  ).catch((err: unknown) => {
    // the name of a document of the project is easily written a little wrong: say who knows the right ones
    if (err instanceof McpToolFailure && err.code === 'not_found' && isListedKind(input.kind) && input.document === undefined) {
      throw new McpToolFailure(err.code, `${err.message} list_spec_documents with kind ${input.kind} has the names.`, err.details)
    }
    throw err
  })
  const { doc, variant, pending, retirement, states, certainty, changed, today, without, notNow, frames, values, shared, goals, cases, twoWays } = await inOrg(deps, ctx, found.org, 'read_spec_document', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.projectId, documentId: found.hit.id })
    const row = await getDocument(tx, found.hit.id)
    const on = (flag: Parameters<typeof deps.app.flags.isEnabled>[0]) => row !== null && !input.offset && deps.app.flags.isEnabled(flag, { orgId: found.org.id, userId: ctx.principal.userId })
    const at = new Date(deps.app.now())
    const relied = on(RULE_CERTAINTY_FLAG)
    // TRC-2: with the person's own rights on each file, as search_knowledge has it: no token of an agent names knowledge files
    const changed = row && !input.offset ? await changedSourcesNote(tx, { userId: ctx.principal.userId }, { id: row.id, projectId: found.hit.projectId }) : null
    const variant = row && (await forVariant(deps, ctx, tx, input, { ...row, projectId: found.hit.projectId }))
    return {
      doc: row,
      variant,
      twoWays: row && variant && on(TWO_WAYS_FLAG) ? twoWaysNote(
        { kind: row.kind, markdown: variant.markdown }, (await projectWritingStandard(tx, found.hit.projectId)).language,
        // with the person's own rights on each file, as `changed`
        await sourceValuesOf(tx, { userId: ctx.principal.userId }, found.hit.projectId, [{ id: row.id, kind: row.kind }]),
      ) : null,
      pending: row && !input.offset ? await pendingSuggestionsNote(tx, row.id, input.suggestions === true) : null,
      retirement: row?.kind === 'feature' && !input.offset ? ((await retirementNotes(tx, [row.id])).get(row.id) ?? null) : null,
      states: row && on(FEATURE_RULES_FLAG) ? await ruleStatesNote(tx, { id: row.id, kind: row.kind, specId: row.specId }, at, { certainty: relied }) : null,
      changed,
      today: row && !input.offset ? ((await codeTodayNotes(tx, ctx.principal.userId, found.hit.projectId, [row], at)).get(row.id) ?? null) : null,
      without: row && !input.offset && coverageOn(deps.app.flags, found.org.id, ctx.principal.userId) ? await withoutSourceNote(tx, { id: row.id, kind: row.kind, projectId: found.hit.projectId }) : null,
      cases: row && on(FULL_DEPTH_FLAG) ? await casesNote(tx, { id: row.id, kind: row.kind }) : null,
      notNow: row && on(SCOPE_FLAG) ? await notNowNote(tx, { kind: row.kind, specId: row.specId }) : null,
      frames: row && !input.offset && frameChangesShown(tx.orgId) ? await framesNote(tx, row.id) : null,
      values: row && !input.offset && configChangesShown(tx.orgId) ? await tableValuesNote(tx, row.id) : null,
      shared: row?.kind === 'requirements' && !input.offset && sharedChangesShown(tx.orgId) ? await sharedRequirementsNote(tx, ctx.principal.userId, row.id) : null,
      goals: row && on(GOALS_FLAG) ? await goalsNote(tx, { id: row.id, kind: row.kind, projectId: found.hit.projectId }) : null,
      certainty: row?.kind === 'feature' && relied ? await ruleCertaintyNote(tx, row.id, at, on('specs.rule_evidence')) : null,
    }
  })
  if (!doc || !variant) throw new McpToolFailure('not_found', `${what} was not found, or you cannot open it.`)
  const { userId } = ctx.principal
  const callers = doc.kind === 'contract' && !input.offset && deps.app.flags.isEnabled(API_CALLERS_FLAG, { orgId: found.org.id, userId }) ? await callersOf(deps, found.org.id, userId, doc.id) : null
  const { result, text } = answerOf({ id: doc.id, kind: doc.kind, revision: doc.revision, ...(pending ? { pendingSuggestions: pending } : {}), ...(retirement ? { retirement } : {}), ...(states ? { ruleStates: states } : {}), ...(certainty ? { ruleCertainty: certainty } : {}), ...(changed ? { changedSources: changed } : {}), ...(today ? { codeToday: today } : {}), ...(without ? { withoutSource: without } : {}), ...(notNow ? { notNow } : {}), ...(frames ? { frames } : {}), ...(values ? { tableValues: values } : {}), ...(shared ? { sharedRequirements: shared } : {}), ...(goals ? { goals } : {}), ...(cases ? { cases } : {}), ...(twoWays ? { twoWays } : {}), ...variant.about, ...(callers ? { apiCallers: callers } : {}) }, variant.markdown, input)
  const places = await placesOf(result, variant.markdown)
  return { result, text: [...(retirement ? [retirementText(retirement)] : []), text, ...(places === null ? [] : [places]), ...(pending ? [pendingSuggestionsText(pending)] : []), ...(states ? [ruleStatesText(states)] : []), ...(certainty ? [ruleCertaintyText(certainty)] : []), ...(today ? [codeTodayText(today)] : []), ...(changed ? [changedSourcesText(changed)] : []), ...(without ? [withoutSourceText(without)] : []), ...(notNow ? [notNowText(notNow)] : []), ...(frames ? [framesNoteText(frames)] : []), ...(values ? [tableValuesText(values)] : []), ...(shared ? [sharedRequirementsText(shared)] : []), ...(goals ? [goalsText(goals)] : []), ...(cases ? [casesText(cases)] : []), ...(twoWays ? [twoWaysText(twoWays)] : []), ...(variant.said === null ? [] : [variant.said]), ...(callers ? [apiCallersText(callers)] : [])].join('\n\n') }
}, { files: (result) => (result.kind === 'knowledge' ? [result.id] : []) })
