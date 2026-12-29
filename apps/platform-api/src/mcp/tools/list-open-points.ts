/**
 * `list_open_points` (REG-1): what is not settled in a project, so that an agent does not write as settled what is not.
 * Contradictions with their sides beside each other and assumptions with what the team goes on with (REG-4), owner, due date, what they concern and, once made, the decision;
 * the next due date first, in pages. RUL-4: a rule that looks wrong (`behaviour`) has the rule with its lines of code, what a person said of it and its bug.
 * IMP-7: what the code does and looks wrong (`oddity`) has its files and who relies on it; without `kind` one that waits is listed after 30 days.
 * `state` asks for the proposed, settled or dismissed ones, `kind` for one of the four, `spec` and `document`
 * for those that concern one spec or document, `point` (`OP-12`) for one with its history.
 *
 * - What a side says is read with the rights the caller's person has now on its source, as in the web app: without
 *   them the side only says that there is one. `specs:read` reads knowledge here, as it does for `search_knowledge`.
 * - Reading only: an agent never decides, assigns or dismisses. Every client with `specs:read` has it.
 * - `feature_disabled`, and not listed, while the kill switch `specs.open_points` is off.
 * - Nothing of a point goes into a log line or an audit entry.
 */
import { codeTodayWords, type OpenPoint, type OpenPointEvent } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../http/errors.ts'
import { translator } from '../../specs/doc-files/words.ts'
import { OPEN_POINTS_FLAG } from '../../specs/open-points/service.ts'
import { historyFor, listPointRows, newOddities, pointsFor, readPoint } from '../../specs/open-points/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, documentUrl, findOne, findSpec, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** What the tool answers while `specs.open_points` is off. */
export const OPEN_POINTS_OFF = "The project's open points are turned off for now in this organisation."

export const openPointsToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(OPEN_POINTS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

/** How the text begins what holds. */
const SETTLED_WORD: Partial<Record<OpenPoint['state'], string>> = { confirmed: 'Confirmed', wrong: 'It was wrong. What holds' }
/** RUL-4: what is right is not what the product does until the bug is resolved. */
const VERDICT_WORD: Partial<Record<NonNullable<OpenPoint['verdict']>, string>> = { keep: 'It stays as it is', fix: 'The code is wrong and will be changed. What is right' }

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
/** A text of several lines in one, so that what each person said still ends where it ends. */
const linesOf = (s: string) => s.split(/\n+/).map(oneLine).filter(Boolean).join(' / ')

export const listOpenPointsTool = defineSpecsTool('list_open_points', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => openPointsToolOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', OPEN_POINTS_OFF, { flag: OPEN_POINTS_FLAG })
  const found = await findOne(deps, ctx, orgs, 'list_open_points', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { id: projectId, key: projectKey, name } = found.hit
  const reader = { userId: ctx.principal.userId }

  const read = await inOrg(deps, ctx, found.org, 'list_open_points', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId })
    if (input.point !== undefined) {
      const row = await readPoint(tx, projectId, Number(input.point.slice('OP-'.length)))
      if (!row) throw new McpToolFailure('not_found', `The project ${projectKey} has no open point ${input.point}.`)
      const history = (await historyFor(tx, reader, row)).slice(-SPECS_MCP_LIMITS.openPointHistory)
      return { points: await pointsFor(tx, reader, projectId, [row]), history, total: 1, nextCursor: null, oddities: 0 }
    }
    const spec = input.spec === undefined ? null : await findSpec(tx, projectId, input.spec)
    if (input.spec !== undefined && !spec) throw new McpToolFailure('not_found', `The project ${projectKey} has no spec ${input.spec}.`)
    const state = input.state ?? 'open'
    const page = await listPointRows(
      tx,
      projectId,
      { state, limit: SPECS_MCP_LIMITS.openPointsPage, ...(input.kind ? { kind: input.kind } : {}), ...(spec ? { specId: spec.id } : {}), ...(input.document ? { documentId: input.document } : {}), ...(input.cursor ? { cursor: input.cursor } : {}) },
      [ctx.principal.userId],
      new Date(deps.app.now()),
    ).catch((err: unknown) => {
      if (err instanceof ApiError && err.code === 'validation_failed') throw new McpToolFailure('invalid_input', 'cursor is not a nextCursor of this list.')
      throw err
    })
    const total = state === 'all' ? Object.values(page.counts).reduce((a, b) => a + b, 0) : page.counts[state]
    // IMP-7: the list of all points leaves out the oddities that wait for less than 30 days; the agent hears of them
    const oddities = input.kind || spec || input.document ? 0 : await newOddities(tx, projectId, state, new Date(deps.app.now()))
    return { points: await pointsFor(tx, reader, projectId, page.rows), history: null, total, nextCursor: page.nextCursor, oddities }
  })

  const base = `${projectUrl(deps, found.org.slug, projectKey)}/open-points`
  const t = translator()
  const toResult = (p: OpenPoint) => ({
    key: p.key,
    url: `${base}/${p.key}`,
    kind: p.kind,
    state: p.state,
    title: p.title,
    note: p.note,
    assumed: p.assumed,
    howToCheck: p.howToCheck,
    ifWrong: p.ifWrong,
    rule: p.rule && {
      id: p.rule.ref,
      text: p.rule.now ?? p.rule.text,
      inText: p.rule.now !== null,
      codeToday: (p.rule.codeToday ?? []).map((c) => codeTodayWords(c, t, (at) => at.slice(0, 10))),
      documentId: p.rule.document?.id ?? null,
      code: p.rule.evidence.map((c) => ({ repository: c.repository, path: c.now?.path ?? c.path, lineFrom: c.now?.lineFrom ?? c.lineFrom, lineTo: c.now?.lineTo ?? c.lineTo })),
    },
    verdict: p.verdict,
    reliedOnBy: p.reliedOnBy,
    code: p.code.map((c) => ({ repository: c.repository, path: c.path, lineFrom: c.lineFrom, lineTo: c.lineTo })),
    bug: p.fix?.bug ? { key: p.fix.bug.key, status: p.fix.bug.status } : null,
    owner: p.ownerName,
    dueOn: p.dueOn,
    sides: p.sides.map((s) => ({ kind: s.kind, readable: s.readable, says: s.says, source: s.name, fileId: s.fileId, fileVersion: s.fileVersion, documentId: s.document?.id ?? null, url: s.url, section: s.headingPath?.length ? s.headingPath.join(' > ') : null, date: s.date })),
    decision: p.decision ? { decision: p.decision.decision, reason: p.decision.reason, by: p.decision.byName, at: p.decision.at } : null,
    concerns: p.links.map((l) => ({
      title: l.spec?.title ?? l.document?.specTitle ?? l.document?.title ?? '',
      spec: l.spec?.slug ?? l.document?.specSlug ?? null,
      documentId: l.document?.id ?? null,
      place: l.anchor,
      url: l.document ? documentUrl(deps, found.org.slug, projectKey, l.document.specSlug, l.document.kind, l.document.id, l.document.name) : `${projectUrl(deps, found.org.slug, projectKey)}/s/${encodeURIComponent(l.spec?.slug ?? '')}`,
    })),
  })
  const points = read.points.map(toResult)
  const history = read.history?.map((e: OpenPointEvent) => ({ event: e.event, at: e.at, by: e.byName, body: e.body, reason: e.reason }))

  const lines = points.flatMap((p) => [
    `- **${p.key}** ${oneLine(p.title)} (${[...(p.kind === 'contradiction' ? [] : [p.kind]), p.state, ...(p.verdict ? [p.verdict] : []), p.owner ? `owner ${oneLine(p.owner)}` : 'no owner', ...(p.dueOn ? [`due ${p.dueOn}`] : [])].join(', ')})`,
    ...(p.note ? [`  - Note: ${linesOf(p.note)}`] : []),
    ...(p.assumed ? [`  - Assumed: ${oneLine(p.assumed)}`] : []),
    ...(p.howToCheck ? [`  - How to check: ${oneLine(p.howToCheck)}`] : []),
    ...(p.ifWrong ? [`  - If it is wrong: ${oneLine(p.ifWrong)}`] : []),
    ...(p.rule ? [`  - The rule${p.rule.inText ? '' : ', which is no longer in its document'}: ${p.rule.id ? `${p.rule.id}: ` : ''}${oneLine(p.rule.text)}${p.rule.code.length > 0 ? ` (${p.rule.code.map((c) => `${c.repository} ${c.path}:${c.lineFrom}-${c.lineTo}`).join(', ')})` : ''}`, ...p.rule.codeToday.map((words) => `    - ${oneLine(words)}`)] : []),
    ...(p.code.length > 0 ? [`  - In the code: ${p.code.map((c) => `${c.repository} ${c.path}${c.lineFrom === null ? '' : `:${c.lineFrom}-${c.lineTo}`}`).join(', ')}`] : []),
    ...(p.reliedOnBy ? [`  - Who relies on it: ${oneLine(p.reliedOnBy)}`] : []),
    ...p.sides.map((s) => (s.readable ? `  - ${oneLine(s.source ?? 'a source that is gone')}${s.section ? `, ${oneLine(s.section)}` : ''}${s.date ? `, ${s.date}` : ''}: “${oneLine(s.says ?? '')}”` : '  - A source that you cannot open.')),
    ...(p.decision ? [`  - ${p.state === 'dismissed' ? 'Dismissed' : `${(p.verdict && VERDICT_WORD[p.verdict]) ?? SETTLED_WORD[p.state] ?? 'Decided'}: ${oneLine(p.decision.decision ?? '')}`}${p.decision.reason ? ` Because: ${oneLine(p.decision.reason)}` : ''}`] : []),
    ...(p.bug ? [`  - Bug: ${p.bug.key}, ${p.bug.status}`] : []),
    ...(p.concerns.length > 0 ? [`  - Concerns: ${p.concerns.map((c) => `${oneLine(c.title)}${c.place ? ` (${c.place})` : ''}`).join('; ')}`] : []),
  ])
  const text = lines.length > 0 ? [`Open points of ${projectKey} (${read.total}):`, ...lines] : [`${projectKey} has no open point that matches.`]
  for (const e of history ?? []) if (e.body) text.push(`- ${e.at.slice(0, 10)}, ${oneLine(e.by ?? 'someone')}: ${oneLine(e.body)}`)
  if (read.oddities > 0) text.push(`Not in this list: ${read.oddities === 1 ? '1 oddity of the code that nobody decided yet. It counts as an open point too: call again with kind oddity for it.' : `${read.oddities} oddities of the code that nobody decided yet. They count as open points too: call again with kind oddity for them.`}`)
  if (read.nextCursor) text.push(`${read.total - points.length} more in all: call again with cursor ${read.nextCursor}.`)
  return { result: { project: { id: projectId, key: projectKey, name }, points, total: read.total, nextCursor: read.nextCursor, ...(history ? { history } : {}) }, text: text.join('\n') }
})
