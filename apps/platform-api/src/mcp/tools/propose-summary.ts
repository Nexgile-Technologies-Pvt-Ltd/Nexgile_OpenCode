/**
 * `propose_summary` (PGE-7, docs/specs/one-page-summary.md): the agent of a chat writes the one-page summary of the product, a folder or a
 * spec, or changes one.
 *
 * - The agent gives statements, each with its part and its sources; the page of eight fixed parts is put together here (`summaryMarkdown`). A
 *   part of which nothing is known says "Not decided yet".
 * - Each source is looked up as the person who asked, and a number or a date of a statement that none of its sources has refuses the call
 *   (`unfoundFacts`), as a person who decides something and whom no source names does. So does a page of more than 350 words.
 * - A new one is a product document of the project, beside what it sums up, and a draft until a person says that it is right. There is one
 *   for each thing. With `summary`, what differs from the page becomes suggestions, which people accept; and what the page was made from is
 *   written down again.
 *
 * Only from an Ask the agent answer (chat-only), in the chat's project, for a person who may add documents there. Kill switch
 * `specs.summaries`. The words of sources are data; none of them goes into a log line.
 */
import { posix } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_KEY_PATTERN, SUMMARY_PART_NAMES, THEME_KEY_PATTERN, WORK_ITEM_KEY_PATTERN, type SummaryOfKind } from '@nexgile/platform-client'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { agentChatHeadingSlug, agentChatHeadingSlugs } from '@nexgile/shared/specs/agent-chat-prompt'
import { itemMentionHref, mentionLinkText } from '@nexgile/spec-editor/mentions'
import { SUMMARY_LIMITS, summaryMarkdown, summaryWords, unfoundFacts, type SummaryLink, type SummaryPart, type SummaryParts, type SummaryStatement } from '@nexgile/spec-model/summary'
import { feedbackActionsOn } from '../../feedback/authz.ts'
import { ApiError } from '../../http/errors.ts'
import { secretIn } from '../../knowledge/hide-secrets.ts'
import { planSuggestions, placeHunk } from '../../specs/agent-jobs/block-diff.ts'
import { SpecsForbidden } from '../../specs/authz.ts'
import { designRoots, documentFilePath } from '../../specs/design-docs/export-path.ts'
import { rebuildDocumentLinks } from '../../specs/design-docs/store.ts'
import { pathInProject, placeAtPath } from '../../specs/folders/for-agent.ts'
import { readFolders, readItems } from '../../specs/folders/store.ts'
import { NEW_SCREENS_FLAG } from '../../specs/home-stages.ts'
import { createSummary, SUMMARIES_FLAG } from '../../specs/summaries/service.ts'
import { findSummary, idsByKind, renewSummary, sourcesNow, summaryOf, type SourceNow, type StoredSource, type SummaryRow } from '../../specs/summaries/store.ts'
import { createBlockSuggestion } from '../../specs/suggestions.ts'
import { projectWritingStandard } from '../../specs/templates.ts'
import { withTurnWrite } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, documentUrl, findSpec, inOrg, projectUrl } from './lookup.ts'
import { turnPlace, type TurnPlace } from './propose.ts'
import { changeActorOf, specsContextOf, suggestionsEnvOf } from './services.ts'

export const SUMMARIES_OFF = 'One-page summaries are turned off for now in this organisation: give the person a short summary in your answer instead.'
const FORBIDDEN = 'Only people who may add and edit documents of this project make a one-page summary: give the person a short summary in your answer instead.'
const NOTHING = 'Nothing was written.'

type Input = SpecsMcpToolInput<'propose_summary'>
type Statement = Input['statements'][number]
type Found = SourceNow & { place?: string | undefined }

/** On while `specs.summaries` is, for who has the new screens: only they show that a page is a summary, and a draft. */
export function summariesToolOn(deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean {
  const subject = { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId }
  return deps.app.flags.isEnabled(SUMMARIES_FLAG, subject) && deps.app.flags.isEnabled(NEW_SCREENS_FLAG, subject)
}

const wrong = (message: string, details?: Record<string, unknown>) => new McpToolFailure('invalid_input', `${message} ${NOTHING}`, details)
const quoted = (words: readonly string[]) => words.map((w) => `"${w}"`).join(', ')

/** Where a statement stands in the call, for the agent that reads a refusal. */
const placeOf = (s: Statement, i: number) => `statements[${i}] (${s.part})`

/** What each statement has to be, before anything is read. */
export function checkStatements(statements: Input['statements']): void {
  for (const part of SUMMARY_PART_NAMES) {
    const count = statements.filter((s) => s.part === part).length
    const max = part === 'what' ? SUMMARY_LIMITS.what : part === 'risk' ? SUMMARY_LIMITS.risk : SUMMARY_LIMITS.statements
    if (count > max) throw wrong(`The part ${part} has ${count} statements, and at most ${max} fit.`)
  }
  for (const [i, s] of statements.entries()) {
    const at = placeOf(s, i)
    if (/[\r\n]/.test(s.text)) throw wrong(`${at}: is one line, without a list or a heading.`)
    if (/\]\(|https?:\/\//.test(s.text)) throw wrong(`${at}: name where it comes from in sources, not as a link in the text.`)
    if (s.decides !== undefined && s.part !== 'decisions') throw wrong(`${at}: decides belongs to the part decisions.`)
    if (!s.isOpen && (s.sources ?? []).length === 0) throw wrong(`${at}: names no source. Name the page that says it, or set isOpen and say what is missing.`)
  }
}

type NamedKind = 'document' | 'item' | 'theme' | 'point' | 'phase' | 'release'
interface Named {
  kind: NamedKind
  ref: string
  /** A heading in the document. */
  place?: string
}

const DOCUMENT_SOURCE = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:#(.+))?$/is
const NAMED_SOURCE = /^(phase|release):\s*(\S.*)$/is

/** What a source names, null for words that name nothing. */
export function namedSource(source: string, projectKey: string): Named | null {
  const document = DOCUMENT_SOURCE.exec(source)
  if (document) return { kind: 'document', ref: document[1]!, ...(document[2]?.trim() ? { place: document[2].trim() } : {}) }
  const named = NAMED_SOURCE.exec(source)
  if (named) return { kind: named[1]!.toLowerCase() as 'phase' | 'release', ref: named[2]! }
  const key = source.toUpperCase()
  // the items first: the key of a project can be the letters of a theme or of an open point
  if (WORK_ITEM_KEY_PATTERN.test(key) && key.startsWith(`${projectKey}-`)) return { kind: 'item', ref: key }
  if (THEME_KEY_PATTERN.test(key)) return { kind: 'theme', ref: key }
  if (OPEN_POINT_KEY_PATTERN.test(key)) return { kind: 'point', ref: key }
  return WORK_ITEM_KEY_PATTERN.test(key) ? { kind: 'item', ref: key } : null
}
const nameOf = (kind: NamedKind, ref: string) => `${kind}:${kind === 'document' || kind === 'phase' || kind === 'release' ? ref.toLowerCase() : ref}`

/** The named sources as they are now, by `nameOf`: read as the person, in the chat's project alone. */
async function lookUp(tx: OrgTx, projectId: string, projectKey: string, named: ReadonlyArray<{ kind: NamedKind; ref: string }>, seesFeedback: boolean): Promise<Map<string, SourceNow>> {
  const refs = (kind: NamedKind) => [...new Set(named.filter((n) => n.kind === kind).map((n) => nameOf(kind, n.ref).slice(kind.length + 1)))]
  const numbers = (kind: NamedKind, prefix: string) => refs(kind).flatMap((ref) => (ref.startsWith(`${prefix}-`) ? [Number(ref.slice(prefix.length + 1))] : []))
  const list = (values: readonly (string | number)[]) => JSON.stringify(values)
  const rows = await tx.named('mcp.propose_summary.refs')<{ kind: NamedKind; ref: string; id: string }>`
    select 'item' as kind, ${projectKey} || '-' || number as ref, id from work_items where org_id = ${tx.orgId} and project_id = ${projectId}
      and number in (select value::int from jsonb_array_elements_text(${list(numbers('item', projectKey))}::text::jsonb))
    union all
    select 'theme', 'THM-' || number, id from feedback_themes where org_id = ${tx.orgId} and project_id = ${projectId} and ${seesFeedback}
      and number in (select value::int from jsonb_array_elements_text(${list(numbers('theme', 'THM'))}::text::jsonb))
    union all
    select 'point', 'OP-' || number, id from open_points where org_id = ${tx.orgId} and project_id = ${projectId}
      and number in (select value::int from jsonb_array_elements_text(${list(numbers('point', 'OP'))}::text::jsonb))
    union all
    select 'phase', lower(name), id from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) in (select value from jsonb_array_elements_text(${list(refs('phase'))}::text::jsonb))
    union all
    select 'release', lower(name), id from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and lower(name) in (select value from jsonb_array_elements_text(${list(refs('release'))}::text::jsonb))`
  const ids = new Map([...rows.map((r): [string, string] => [nameOf(r.kind, r.ref), r.id]), ...refs('document').map((id): [string, string] => [nameOf('document', id), id])])
  const kinds = [...ids].map(([name, id]) => ({ kind: name.slice(0, name.indexOf(':')) as NamedKind, id }))
  const now = await sourcesNow(tx, projectId, idsByKind(kinds), { withText: true })
  return new Map([...ids].flatMap(([name, id]) => (now.has(id) ? [[name, now.get(id)!] as const] : [])))
}

const REFS: Record<NamedKind, string> = {
  document: 'is no document of this project that the person can open, or it is a skill or a summary itself. list_spec_documents names them',
  item: 'is no work item of this project',
  theme: 'is no theme of this project, or the person does not read its feedback',
  point: 'is no open point of this project',
  phase: 'is no phase of this project. list_work_items names them in phases',
  release: 'is no release of this project',
}

interface Prepared {
  /** What it is of, and its name for the page's address. */
  of: { kind: SummaryOfKind; id: string | null; slug: string; path: string[] | null }
  existing: SummaryRow | null
  /** The page as it is now, of `existing`. */
  base: string
  title: string
  markdown: string
  words: number
  notDecided: SummaryPart[]
  sources: StoredSource[]
  projectKey: string
}

/** Everything that is checked before something is written: the person's right, what it is of, and each statement. */
async function prepare(deps: McpToolDeps, input: Input, ctx: McpToolContext, tx: OrgTx, place: TurnPlace): Promise<Prepared> {
  const { scopes: _tokenScopes, ...person } = ctx.actor
  const projectId = place.projectId
  try {
    // the token's own right, then the person's: who may add documents to the project
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId })
    await authorizeAction(deps, tx, person, 'spec.create', { projectId })
    if (input.summary) await authorizeAction(deps, tx, person, 'document.edit', { projectId, documentId: input.summary })
  } catch (err) {
    if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', FORBIDDEN)
    throw err
  }
  const [project] = await tx.named('mcp.propose_summary.project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  const projectKey = project!.key
  const existing = input.summary ? await findSummary(tx, input.summary) : null
  if (input.summary && existing?.projectId !== projectId) throw wrong('summary: is no one-page summary of this project. Leave it out to make one.')
  const of = existing ? { kind: existing.ofKind, id: existing.ofId, slug: '', path: null } : await subject(tx, projectId, input)
  if (!existing) {
    const there = await summaryOf(tx, projectId, of)
    if (there) throw wrong(`There is a one-page summary of this already: ${there.title} (${there.documentId}). Read it with read_spec_document, and call again with summary to change it.`, { summary: there.documentId })
  }

  // each statement with what its sources say
  const seesFeedback = (await feedbackActionsOn(tx, ctx.actor.userId, projectId))?.has('feedback.read') ?? false
  const statements = input.statements.map((s, i) => {
    const at = placeOf(s, i)
    const named = (s.sources ?? []).map((source) => {
      const one = namedSource(source, projectKey)
      if (!one) throw wrong(`${at}: the source "${source}" names nothing. Give the id of a document (with #heading for a place in it), a key such as ${projectKey}-12, THM-1 or OP-3, phase:name or release:name.`)
      return one
    })
    return { part: s.part, at, s, named }
  })
  const found = await lookUp(tx, projectId, projectKey, statements.flatMap((s) => s.named), seesFeedback)
  const roots = await designRoots(tx, projectId)
  const base = `${projectUrl(deps, place.org.slug, projectKey)}`
  const origin = base.slice(0, base.indexOf('/o/'))
  const linkOf = (source: Found): SummaryLink => {
    const key = source.key ?? ''
    if (source.kind === 'item') return { text: key, href: itemMentionHref(origin, { kind: 'work_item', orgSlug: place.org.slug, projectKey, ref: key }) }
    if (source.kind === 'theme') return { text: key, href: itemMentionHref(origin, { kind: 'theme', orgSlug: place.org.slug, projectKey, ref: key }) }
    if (source.kind === 'point') return { text: key, href: `${base}/open-points/${key}` }
    if (source.kind === 'phase') return { text: mentionLinkText(source.title), href: `${base}/items/roadmap` }
    if (source.kind === 'release') return { text: mentionLinkText(source.title), href: `${base}/releases/${source.id}` }
    const d = source.document!
    const file = documentFilePath(roots, { kind: d.kind as Parameters<typeof documentFilePath>[1]['kind'], name: d.name, specSlug: d.specSlug, exportPath: source.exportPath })
    const href = file ? posix.relative(roots.steeringRoot, file).split('/').map(encodeURIComponent).join('/') : documentUrl(deps, place.org.slug, projectKey, d.specSlug, d.kind, source.id, d.name)
    return { text: mentionLinkText(source.place ? `${source.title}, ${source.place}` : source.title), href: source.place ? `${href}#${encodeURIComponent(agentChatHeadingSlug(source.place))}` : href }
  }
  const parts = Object.fromEntries(SUMMARY_PART_NAMES.map((part) => [part, [] as SummaryStatement[]])) as Record<SummaryPart, SummaryStatement[]>
  const sources = new Map<string, StoredSource>()
  for (const { part, at, s, named } of statements) {
    const of: Found[] = named.map(({ kind, ref, place: heading }) => {
      const source = found.get(nameOf(kind, ref))
      if (!source) throw wrong(`${at}: the source ${ref} ${REFS[kind]}.`)
      if (heading !== undefined && !agentChatHeadingSlugs(source.text).includes(agentChatHeadingSlug(heading))) throw wrong(`${at}: "${source.title}" has no heading "${heading}". Copy it from the document, or leave it out.`)
      return { ...source, place: heading }
    })
    const texts = of.map((source) => `${source.title}\n${source.key ?? ''}\n${source.text}`)
    const unfound = unfoundFacts(s.text, texts)
    if (unfound.length > 0) {
      throw wrong(`${at}: ${quoted(unfound)} ${unfound.length === 1 ? 'stands' : 'stand'} in none of its sources. Copy numbers and dates as a source has them and name that source, or say that it is not decided (isOpen). Never work one out.`, { part, unfound })
    }
    if (s.decides !== undefined && !texts.some((text) => text.toLowerCase().includes(s.decides!.toLowerCase()))) {
      throw wrong(`${at}: none of its sources names "${s.decides}", who is said to decide. Leave decides out when no page says it.`)
    }
    const links = of.map(linkOf)
    parts[part].push({ text: s.text, links: links.filter((link, i) => links.findIndex((l) => l.href === link.href) === i), ...(s.isOpen ? { isOpen: true } : {}), ...(s.decides !== undefined ? { decides: s.decides } : {}) })
    for (const { kind, id, stamp } of of) sources.set(id, { kind, id, stamp })
  }
  if (of.kind === 'product') await requireDates(tx, projectId, parts.when, statements.filter((s) => s.part === 'when').some((s) => s.named.length > 0))

  const { language } = await projectWritingStandard(tx, projectId)
  const markdown = summaryMarkdown({ title: input.title, language: language ?? 'en', parts: parts satisfies SummaryParts })
  const words = summaryWords(markdown)
  if (words > SUMMARY_LIMITS.words) throw wrong(`The page has ${words} words, and at most ${SUMMARY_LIMITS.words} fit on it, titles and names of sources included. Say less: ${words - SUMMARY_LIMITS.words} words have to go.`, { words, max: SUMMARY_LIMITS.words })
  const secret = secretIn(markdown)
  if (secret) throw new McpToolFailure('secret_found', `The page looks like it holds a password or a key. ${NOTHING} Leave it out.`, { rule: secret.rule })
  const [doc] = existing ? await tx.named('mcp.propose_summary.base')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${existing.documentId}` : []
  const notDecided = SUMMARY_PART_NAMES.filter((part) => parts[part].some((s) => s.isOpen) || (parts[part].length === 0 && part !== 'decisions' && part !== 'risk'))
  return { of, existing, base: doc?.markdown ?? '', title: input.title, markdown, words, notDecided, sources: [...sources.values()], projectKey }
}

/** The product, or the folder or the spec that the call names. */
async function subject(tx: OrgTx, projectId: string, input: Input): Promise<Prepared['of']> {
  if (input.folder && input.spec) throw wrong('Name a folder or a spec, not both; without both it is of the product.')
  const pathOf = async (folderId: string | null): Promise<string[] | null> => {
    if (folderId === null) return null
    const folders = new Map((await readFolders(tx, projectId)).map((f) => [f.id, f]))
    const names: string[] = []
    for (let at = folders.get(folderId); at; at = at.parentId ? folders.get(at.parentId) : undefined) names.unshift(at.name)
    return names
  }
  if (input.folder) {
    const { folderId, names } = await pathInProject(tx, projectId, input.folder)
    if (folderId === null) throw wrong(`folder: this project has no folder ${names.join(' / ')}. list_spec_documents names the folders.`)
    return { kind: 'folder', id: folderId, slug: names.at(-1)!, path: names }
  }
  if (input.spec) {
    const spec = await findSpec(tx, projectId, input.spec)
    if (!spec) throw wrong(`spec: this project has no spec ${input.spec}. list_spec_documents names them.`)
    const item = (await readItems(tx, projectId)).find((i) => i.specId === spec.id)
    return { kind: 'spec', id: spec.id, slug: spec.slug, path: await pathOf(item?.folderId ?? null) }
  }
  return { kind: 'product', id: null, slug: '', path: null }
}

/** Dates that are written down are not "not decided": a page of the product that names none of them is sent back once more. */
async function requireDates(tx: OrgTx, projectId: string, when: readonly SummaryStatement[], hasSource: boolean): Promise<void> {
  if (hasSource || when.some((s) => !s.isOpen)) return
  const dated = await tx.named('mcp.propose_summary.dates')<{ kind: string; name: string; day: string }>`
    select 'phase' as kind, name, to_char(coalesce(target_date, start_date), 'YYYY-MM-DD') as day from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and coalesce(target_date, start_date) is not null
    union all
    select 'release', name, to_char(release_date, 'YYYY-MM-DD') from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and state = 'planned' and release_date is not null
    order by day limit 10`
  if (dated.length === 0) return
  throw wrong(`The part when says that no date is decided, and the project has dates: ${dated.map((d) => `the ${d.kind} "${d.name}", ${d.day}`).join('; ')}. Say them, with phase:name or release:name as the source.`)
}

export const proposeSummaryTool = defineSpecsTool(
  'propose_summary',
  async (deps, input, ctx) => {
    const { place, prepared } = await checked(deps, input, ctx)
    const url = (id: string, name: string) => documentUrl(deps, place.org.slug, prepared.projectKey, null, 'product', id, name)
    const actor = changeActorOf(ctx)
    if (!prepared.existing) {
      const made = await inOrg(deps, ctx, place.org, 'propose_summary', async (tx) => {
        const { of } = prepared
        try {
          const doc = await createSummary(tx, specsContextOf(deps, ctx), actor, place.projectId, { ...prepared, of })
          if (of.path) await placeAtPath(tx, specsContextOf(deps, ctx), actor, place.projectId, of.path, { kind: 'document', id: doc.id })
          await rebuildDocumentLinks(tx, doc.id)
          return doc
        } catch (err) {
          if (err instanceof ApiError && err.code === 'limit_reached') throw new McpToolFailure('limit_reached', `This project has as many product pages as there can be. ${NOTHING} Tell the person, who can delete some.`)
          throw err
        }
      })
      return {
        result: { summary: { id: made.id, title: prepared.title, url: url(made.id, made.name), isDraft: true }, words: prepared.words, notDecided: prepared.notDecided, suggestions: 0, skipped: 0 },
        text: [`"${prepared.title}" is a draft on ${url(made.id, made.name)}: ${prepared.words} words from ${prepared.sources.length} ${prepared.sources.length === 1 ? 'source' : 'sources'}. It stays a draft until a person presses This is right there.`, ...undecidedSaid(prepared), 'Give the person the link.'].join('\n'),
      }
    }

    const { documentId, name, title } = prepared.existing
    const plan = planSuggestions({ base: prepared.base, reply: prepared.markdown, kind: 'product' })
    const env = suggestionsEnvOf(deps)
    const own = new Set<string>()
    let skipped = 0
    for (const { hunk, markdown } of plan.suggestions) {
      const made = await withTurnWrite(
        deps,
        ctx,
        { kind: 'suggestion', documentId },
        () => createBlockSuggestion(env, actor, place.org.id, documentId, { place: (doc) => ((at) => at && { ...at, markdown })(placeHunk(doc, plan.baseKeys, hunk, own)) }),
        (result) => !('skipped' in result),
      )
      if ('skipped' in made) skipped++
      else own.add(made.row.id)
    }
    if (skipped > 0 && own.size === 0) throw new McpToolFailure('version_conflict', `The page changed meanwhile, or suggestions wait for the same places. ${NOTHING} Read it again with read_spec_document, and call again.`)
    await inOrg(deps, ctx, place.org, 'propose_summary', (tx) => renewSummary(tx, documentId, prepared.sources, { userId: ctx.actor.userId, at: new Date(deps.app.now()) }))
    const count = own.size
    return {
      result: { summary: { id: documentId, title, url: url(documentId, name), isDraft: prepared.existing.rightSha256 !== prepared.existing.sha256 }, words: prepared.words, notDecided: prepared.notDecided, suggestions: count, skipped },
      text: [
        count === 0
          ? `The page says this already: it is up to date, and nothing was suggested. ${url(documentId, name)}`
          : `${count} ${count === 1 ? 'suggestion waits' : 'suggestions wait'} for a person on ${url(documentId, name)}: the page would have ${prepared.words} words.`,
        ...(skipped > 0 ? [`${skipped} ${skipped === 1 ? 'part was' : 'parts were'} left out, because the page changed there meanwhile: read it again before you try once more.`] : []),
        ...undecidedSaid(prepared),
      ].join('\n'),
    }
  },
  // a call that waits for a person is checked first, without writing anything
  { beforeHold: async (deps, input, ctx) => void (await checked(deps, input, ctx)) },
)

const undecidedSaid = ({ notDecided }: Prepared) => (notDecided.length === 0 ? [] : [`Not decided: ${notDecided.join(', ')}. Ask the person one question about the most important of these with ask_questions.`])

async function checked(deps: McpToolDeps, input: Input, ctx: McpToolContext): Promise<{ place: TurnPlace; prepared: Prepared }> {
  const place = await turnPlace(deps, ctx, 'propose_summary')
  if (!summariesToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', SUMMARIES_OFF, { flag: SUMMARIES_FLAG })
  checkStatements(input.statements)
  return { place, prepared: await inOrg(deps, ctx, place.org, 'propose_summary', (tx) => prepare(deps, input, ctx, tx, place)) }
}
