/**
 * TRC-9: what an agent or a program writes from a restricted knowledge file waits for the person it works for.
 *
 * A text rests on every file whose words the conversation got, whatever the agent says about its sources: the files noted on the
 * answers of the chat (`given_files`), those a connected program read in the last day (`program_given_files`), and those that the call
 * names. When one of them is restricted for the people of the project (specs/restricted/files.ts), the call is not made: it is kept
 * (`spec_held_texts`) and the agent is told that a person decides (`needs_person`). An agent that calls again, or that takes another
 * tool to say the same, is asked again: there is no way for it to answer by itself.
 *
 * KNW-3: what goes to a page in the person's own private area does not wait, since nobody else reads it. The page keeps what it rests on
 * (`carried`), so that it has the mark once it is published. What the person keeps for themselves is such a file for everybody else, so
 * a text from it into the project waits as any other.
 *
 * Nothing waits here when it waits elsewhere: a chat's proposals are cards that only its person sees, and Create asks
 * (agent-chat/service.ts, `applyProposal`).
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_TOOLS, type SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import type { RestrictedSources } from '@nexgile/platform-client'
import { readableKnowledgeFiles } from '../knowledge/authz.ts'
import { textArray } from '../modules/oauth/clients.ts'
import { fileIdsIn, NAMED_MAX, peopleOf, restrictedAmong, saidOf, type RestrictedFile } from '../specs/restricted/files.ts'
import { keepText, PROGRAM_READS_MS, type HeldRow, type IdName } from '../specs/restricted/held.ts'
import { RESTRICTED_FLAG } from '../specs/restricted/switch.ts'
import { callerKeyOf, type McpClientInfo, type McpPrincipal } from './actor.ts'
import { isPlaceOf, privateAmong, projectOfArea } from '../specs/private-areas/store.ts'
import type { AgentTurnRef } from './agent-turn.ts'
import { modelOfCall, type CarriedCall, type HeldCallAnswer, type McpToolContext, type McpToolDeps } from './tools/define.ts'
import { findOne, findVisibleDocument, findVisibleItem, findVisibleProject, organisationsOf, projectUrl } from './tools/lookup.ts'

/**
 * Every tool that writes (`access: 'write'`; restricted.test.ts holds the two lists together).
 *
 * - `waits`: its text is read by the project as soon as it is made;
 * - `card`: in a chat it makes a card for its person, whose Create asks; an automation's call waits;
 * - `nothing`: it says nothing that the agent wrote, or nobody but its person reads it.
 */
type Rule = 'waits' | 'card' | 'nothing' | ((input: Record<string, unknown>) => boolean)
/** Without the list the call only reads what is there (what a person has to decide on), so nothing waits. */
const withList = (name: string) => (input: Record<string, unknown>): boolean => {
  const list = input[name]
  return Array.isArray(list) && list.length > 0
}
export const RESTRICTED_TOOL_RULES: Readonly<Partial<Record<SpecsMcpToolName, Rule>>> = {
  suggest_spec_change: 'waits',
  comment_on_document: 'waits',
  report_difference: 'waits',
  add_comment: 'waits',
  create_work_item: 'waits',
  update_work_item: 'waits',
  // CWK-8: it takes an item and says nothing
  start_next_work_item: 'nothing',
  // NXT-1: the question stands in a list that the project reads; a meeting, a run or a decision is only named
  look_what_follows: (input) => typeof input.question === 'string',
  update_work_item_status: (input) => typeof input.note === 'string',
  create_knowledge_note: 'waits',
  suggest_knowledge_change: 'waits',
  submit_feedback: 'waits',
  create_feedback_theme: 'waits',
  write_programme_week: 'waits',
  // the notes are read by everybody who sees the automation, and by its next run
  note_for_next_run: 'waits',
  // shown only to people who may read the file or the ticket that it names
  note_only_on_paper: 'nothing',
  // the patterns are read by the run's own second answer; its proposals by everybody who sees the skills
  note_learning_patterns: 'nothing',
  propose_improvement: 'waits',
  record_topics: 'waits',
  record_requirement_cases: 'waits',
  record_test_result: 'waits',
  file_bug: 'waits',
  check_platform_upgrade: withList('findings'),
  suggest_quality_targets: 'waits',
  suggest_measured_targets: 'waits',
  suggest_from_copy: withList('suggest'),
  propose_wireframe: 'waits',
  propose_test_links: 'waits',
  // without a plan it only answers the form of one
  propose_test_data: (input) => input.plan !== undefined,
  // a draft of its person, who shows it to everybody with one press
  propose_drawing: 'waits',
  // a new one is a card, and Create asks; the suggestions on one that exists are there at once
  propose_summary: (input) => input.summary !== undefined && input.statements !== undefined,
  propose_parity: 'waits',
  propose_goal_links: withList('links'),
  propose_difference_reasons: withList('reasons'),
  propose_cutover: withList('steps'),
  propose_closing: withList('points'),
  propose_merge: withList('rows'),
  propose_question_sets: withList('sets'),
  propose_open_point: 'waits',
  propose_terms: 'waits',
  propose_document: 'card',
  propose_structure: 'card',
  propose_work_items: 'card',
  propose_work_item_changes: 'card',
  propose_rename: 'card',
  propose_move: 'card',
  propose_delete: 'card',
  propose_contract: 'card',
  propose_test_cases: 'card',
  triage_feedback: 'card',
  update_feedback_theme: 'card',
  merge_feedback_themes: 'card',
  // who made the list of demands was asked about its files (specs/demands): the demands quote them
  propose_demands: 'nothing',
  propose_demand_links: 'nothing',
  // an address, a ticket's file, and how far a workflow is
  link_pull_request: 'nothing',
  read_ticket_file: 'nothing',
  set_workflow_state: 'nothing',
  // a session through a lost program: it reads no knowledge file
  record_screen: 'nothing',
  record_try: 'nothing',
  note_program: 'nothing',
}

const waits = (tool: string, input: Record<string, unknown>, turn: AgentTurnRef | null): boolean => {
  const rule = Object.hasOwn(RESTRICTED_TOOL_RULES, tool) ? RESTRICTED_TOOL_RULES[tool as SpecsMcpToolName]! : 'nothing'
  if (typeof rule === 'function') return rule(input)
  return rule === 'waits' || (rule === 'card' && Boolean(turn?.automation))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const heldPageUrl = (deps: McpToolDeps, orgSlug: string, projectKey: string): string => `${projectUrl(deps, orgSlug, projectKey)}/waiting-texts`

/** "a knowledge file that 5 of the 23 people of this project may read" */
export function restrictedWords(s: RestrictedSources): string {
  const what = s.files === 1 ? 'a knowledge file' : `${s.files} knowledge files`
  if (!s.limited) return `${what} with a confidentiality label`
  return s.readers === null ? `${what} that not everybody of this project may read` : `${what} that only ${s.readers} of the ${s.people} people of this project may read`
}

/** Files named to the agent; a longer list says how many more. */
const IDS_TOLD = 10
/**
 * Which files they are, by id and never by name: the agent has the ids beside what it read, and without them it takes some other
 * file for the restricted one and keeps that one's words back (#1116).
 */
const idsOf = (files: readonly Pick<RestrictedFile, 'id'>[]): string => {
  const ids = files.slice(0, IDS_TOLD).map((f) => f.id)
  const more = files.length - ids.length
  return `${ids.length === 1 ? 'file' : 'files'} ${ids.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

const told = (said: RestrictedSources, files: readonly RestrictedFile[], tool: string, id: string, rest: string): string =>
  `Not sent: this text rests on ${restrictedWords(said)} (${idsOf(files)}). The person it is for decides whether the project may see it, so the call of ${tool} waits for them (${id}). ` +
  `Do not make it again, and do not write what ${files.length === 1 ? 'that file says' : 'those files say'} anywhere else. What you read in other places you may say. ${rest}`

interface Asking {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  documentId: string | null
  fileIds: string[]
  /** KNW-3: it goes to the caller's own private area, whose id is `projectId`. */
  isPrivate: boolean
}

/** The conversation's files and its place. Null: nothing to ask, or the call itself says why it is refused. */
async function ofTurn(deps: McpToolDeps, ctx: McpToolContext, turn: AgentTurnRef, input: Record<string, unknown>): Promise<Asking | null> {
  const row = await deps.app.db.withOrg(
    turn.orgId,
    async (tx) => {
      const [chat] = await tx.named('mcp.restricted.chat')<{ projectId: string; projectKey: string; orgSlug: string; leftOut: string[]; given: string[] | null; status: string }>`
        select c.project_id as "projectId", p.key as "projectKey", o.slug as "orgSlug", c.left_out_files as "leftOut", m.status,
          (select array_agg(distinct g.id) from spec_agent_chat_messages a cross join lateral unnest(a.given_files) g(id) where a.org_id = c.org_id and a.chat_id = c.id and a.role = 'agent') as given
        from spec_agent_chats c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id join organizations o on o.id = c.org_id
          join spec_agent_chat_messages m on m.org_id = c.org_id and m.id = ${turn.messageId} and m.chat_id = c.id
        where c.org_id = ${tx.orgId} and c.id = ${turn.chatId} and c.deleted_at is null`
      if (!chat) return null
      const document = await documentIn(tx, chat.projectId, ctx.principal.userId, input.document)
      return { ...chat, document, named: await namedIn(tx, ctx, input) }
    },
    { userId: ctx.principal.userId, name: 'mcp.restricted.chat' },
  )
  if (!row || row.status !== 'streaming') return null
  // no such document in the chat's project: the call says so itself
  if (row.document === null && typeof input.document === 'string' && UUID.test(input.document)) return null
  const leftOut = new Set(row.leftOut)
  return { orgId: turn.orgId, orgSlug: row.orgSlug, projectId: row.document?.projectId ?? row.projectId, projectKey: row.projectKey, documentId: row.document?.id ?? null, isPrivate: row.document !== null && row.document.projectId !== row.projectId, fileIds: [...new Set([...(row.given ?? []), ...row.named])].filter((id) => !leftOut.has(id)) }
}

/** The files that a call names. One that the agent may not read is the call's to refuse: that it is there, and restricted, is not said here. */
const namedIn = async (tx: OrgTx, ctx: McpToolContext, input: Record<string, unknown>): Promise<string[]> =>
  tx.readForModel(modelOfCall(ctx), async () => [...(await readableKnowledgeFiles(tx, ctx.principal.userId, [...fileIdsIn(input)])).keys()])

/** The document that a call names, when it is one of the project, or of the person's own private area in it. */
async function documentIn(tx: OrgTx, projectId: string, userId: string, document: unknown): Promise<{ id: string; projectId: string } | null> {
  if (typeof document !== 'string' || !UUID.test(document)) return null
  const [row] = await tx.named('mcp.restricted.document')<{ id: string; projectId: string }>`select id, project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${document} and deleted_at is null`
  return row && (await isPlaceOf(tx, row.projectId, projectId, userId)) ? row : null
}

/** Where a program's call would write: the place of the document, the item, the project or the file that it names. */
async function ofProgram(deps: McpToolDeps, ctx: McpToolContext, tool: string, input: Record<string, unknown>): Promise<Asking | null> {
  const caller = callerKeyOf(ctx.principal)
  const since = new Date(deps.app.now() - PROGRAM_READS_MS)
  const orgs = await organisationsOf(deps, ctx, typeof input.organisation === 'string' ? input.organisation : undefined)
  const { hit, org } = await findOne(deps, ctx, orgs, tool, 'What the call names', async (tx): Promise<{ projectId: string; documentId: string | null; projectKey: string; fileIds: string[]; isPrivate: boolean } | null> => {
    let place: { projectId: string; documentId: string | null } | null = null
    if (typeof input.document === 'string') {
      const doc = UUID.test(input.document) ? await findVisibleDocument(deps, tx, ctx.actor, input.document) : null
      place = doc && { projectId: doc.projectId, documentId: doc.id }
    } else if (typeof input.item === 'string') {
      const item = await findVisibleItem(deps, tx, ctx.actor, input.item)
      place = item && { projectId: item.projectId, documentId: null }
    } else if (typeof input.project === 'string') {
      const project = await findVisibleProject(deps, tx, ctx.actor, input.project)
      place = project && { projectId: project.id, documentId: null }
    } else if (typeof input.file === 'string' && UUID.test(input.file)) {
      const [file] = await tx.named('mcp.restricted.file_place')<{ projectId: string | null }>`
        select coalesce(f.project_id, (select p.id from spec_projects p where p.org_id = f.org_id and p.kind = 'org_knowledge')) as "projectId" from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${input.file} and f.status <> 'deleted'`
      place = file?.projectId ? { projectId: file.projectId, documentId: null } : null
    }
    if (!place) return null
    const [project] = await tx.named('mcp.restricted.project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${place.projectId}`
    const read = await tx.named('mcp.restricted.program')<{ id: string }>`select file_id as id from program_given_files where org_id = ${tx.orgId} and caller = ${caller} and given_at > ${since}`
    return { ...place, isPrivate: (await projectOfArea(tx, place.projectId)) !== null, projectKey: project?.key ?? '', fileIds: [...new Set([...read.map((r) => r.id), ...(await namedIn(tx, ctx, input))])] }
  })
  return { orgId: org.id, orgSlug: org.slug, ...hit }
}

/** What is needed to make a program's call later as the same program: who it is, and never a credential. */
function programOf(principal: McpPrincipal, client: McpClientInfo | null): Record<string, unknown> {
  const name = client?.name ?? principal.clientName
  const { kind, userId, clientId, clientName, scopes } = principal
  const who = principal.kind === 'oauth' ? { grantId: principal.grantId, resource: principal.resource, expiresAt: principal.expiresAt } : { tokenId: principal.tokenId, orgId: principal.orgId, tokenKind: principal.tokenKind, serviceRole: principal.serviceRole, grantId: null }
  return { name: name.slice(0, 200), info: client, principal: { kind, userId, clientId, clientName: clientName.slice(0, 200), scopes: [...scopes], ...who } }
}

/**
 * Keeps a call whose text rests on a restricted file (its input checked), or says what a private page has to keep of it. Null: it can be made now. The refusals of the call itself
 * (a document that is not there, an answer that ended) are the call's to say.
 */
export async function askBefore(deps: McpToolDeps, ctx: McpToolContext, tool: string, input: Record<string, unknown>, check: () => Promise<void | IdName[]> = async () => {}): Promise<HeldCallAnswer | CarriedCall | null> {
  const turn = ctx.agentTurn ?? null
  if (ctx.testTurn || ctx.programTurn || ctx.studioTurn || turn?.approved || !waits(tool, input, turn)) return null
  const asking = turn ? await ofTurn(deps, ctx, turn, input) : await ofProgram(deps, ctx, tool, input).catch(notFound)
  if (!asking || asking.fileIds.length === 0) return null
  const userId = ctx.principal.userId
  const isOn = (flag: typeof RESTRICTED_FLAG | 'specs.agent_writes') => deps.app.flags.isEnabled(flag, { orgId: asking.orgId, userId })
  if (!isOn(RESTRICTED_FLAG) || (turn && !isOn('specs.agent_writes'))) return null
  ctx.scope.orgId = asking.orgId
  if (!asking.isPrivate) ctx.scope.projectId = asking.projectId
  const { requestId: _again, ...args } = input
  const found = await deps.app.db.withOrg(
    asking.orgId,
    async (tx) => {
      const people = await peopleOf(tx, asking.projectId)
      const files = await restrictedAmong(tx, asking.projectId, people, asking.fileIds)
      if (!asking.isPrivate) return files.length === 0 ? null : { files, said: await saidOf(tx, people, files) }
      // KNW-3: a private page may rest on another one of the same person: that is nothing to be marked for
      const own = new Set((await privateAmong(tx, files.map((f) => f.id))).map((f) => f.id))
      const others = files.filter((f) => !own.has(f.id))
      return others.length === 0 ? null : { files: others, said: null }
    },
    { userId, name: 'mcp.restricted.files' },
  )
  if (!found) return null
  const { files, said } = found
  if (said === null) return { kind: 'carried', files }
  const names = await check()
  return deps.app.db.withOrg(
    asking.orgId,
    async (tx): Promise<HeldCallAnswer> => {
      const from = turn
        ? { origin: turn.automation ? ('automation' as const) : ('chat' as const), chatId: turn.chatId, messageId: turn.messageId, ...(turn.automation ? { client: { name: turn.automation.name.slice(0, 200) } } : {}) }
        : { origin: 'program' as const, caller: callerKeyOf(ctx.principal), client: programOf(ctx.principal, ctx.client) }
      const kept = await keepText(tx, { projectId: asking.projectId, personId: userId, tool, documentId: asking.documentId, content: { arguments: args, ...(names ? { names } : {}) }, files, ...from }, new Date(deps.app.now()))
      if (!kept) return { kind: 'refused', message: `Not sent: this text rests on ${restrictedWords(said)}, and too many texts wait for a person already. They are at ${heldPageUrl(deps, asking.orgSlug, asking.projectKey)}. Finish without it, and say so.` }
      const rest = !turn
        ? `Tell them to open ${heldPageUrl(deps, asking.orgSlug, asking.projectKey)}.`
        : turn.automation
          ? 'Say in your answer that it waits, and for whom.'
          : 'They see it with Send anyway, Leave out and Cancel under your answer. Say in your answer that it waits for them.'
      return { kind: 'held', ...kept, message: told(said, files, tool, kept.id, rest) }
    },
    { userId, name: 'mcp.restricted.hold' },
  )
}

/** The call says itself that what it names is not there. */
const notFound = (err: unknown): null => {
  if (err instanceof Error && 'code' in err && typeof err.code === 'string') return null
  throw err
}

/** Notes for a connected program which files it got words of. A chat's answer and a job note them on themselves (kept-files.ts). */
export async function noteProgramReads(deps: McpToolDeps, ctx: McpToolContext, orgId: string, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length === 0) return
  await deps.app.db.withOrg(
    orgId,
    (tx) => tx.named('mcp.restricted.note')`
      insert into program_given_files (org_id, caller, file_id, user_id, given_at)
      select ${tx.orgId}, ${callerKeyOf(ctx.principal)}, t.id, ${ctx.principal.userId}, ${new Date(deps.app.now())} from knowledge_files_there(${textArray([...new Set(fileIds)].slice(0, NAMED_MAX))}::uuid[]) t(id)
      on conflict (org_id, caller, file_id) do update set given_at = excluded.given_at`,
    { userId: ctx.principal.userId, name: 'mcp.restricted.note' },
  )
}

/** The caller of a held program's call, as `programOf` kept it. */
export function programPrincipal(row: Pick<HeldRow, 'client' | 'personId'>): { principal: McpPrincipal; client: McpClientInfo | null } | null {
  const kept = row.client as { principal?: Record<string, unknown>; info?: McpClientInfo | null } | null
  if (!kept?.principal || kept.principal.userId !== row.personId) return null
  return { principal: kept.principal as unknown as McpPrincipal, client: kept.info ?? null }
}
