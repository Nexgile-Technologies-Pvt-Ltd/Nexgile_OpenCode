/**
 * `read_ticket_file` (JSY-3, docs/specs/jira.md): a file attached to a copied ticket becomes a knowledge file of the
 * project (trackers/files.ts), so that `read_knowledge_file` reads it and a requirement can name its page as a source.
 *
 * - The one call of these tools that asks the tracker, with the token that reads. Nothing changes there.
 * - It adds to the project, so it needs `knowledge.manage` (an Editor, Admin or Owner, with `specs:write`), as an upload does:
 *   in a chat only in the chat's project, and from a coding agent while `specs.coding_agent_writes` is on. No automation has it.
 * - `feature_disabled` as `read_tracker_item`, and while `specs.knowledge` is off.
 * - The file's name goes into no log line; what came is audited as `specs.knowledge.file_added`.
 */
import { trackerName } from '@nexgile/platform-client'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { noteConnection } from '../../knowledge/connections/service.ts'
import { TOO_LARGE } from '../../knowledge/connections/session.ts'
import { mayManageKnowledge } from '../../specs/agent-chat/proposals.ts'
import { TRACKER_COMMENTS_FLAG } from '../../trackers/comments.ts'
import { bringFile, TicketFileRefused, type TicketFileProblem } from '../../trackers/files.ts'
import { connectionProblem, NOT_THE_CONNECTION } from '../../trackers/read.ts'
import { checkTurnWrite } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { requireCodingAgentWrites } from './coding-agent-writes.ts'
import { knowledgeContextOf } from './create-knowledge-note.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf } from './lookup.ts'
import { ticketKeyIn } from './list-tracker-items.ts'
import { chosenTracker, TICKET_COMMENTS_OFF, ticketToolsOn } from './read-tracker-item.ts'

/** Below the 30 s of the endpoint's requests. */
const TIMEOUT_MS = 28_000

const REFUSED: Record<TicketFileProblem, string> = {
  not_there: 'The ticket has no such file, or has it no longer. Take the id from files of read_tracker_item.',
  not_connected: 'The project of this ticket is not connected any more, so its files cannot be fetched. Ask the person to upload the file to Knowledge.',
  type: 'Knowledge does not take files of this type, so it was not fetched. Tell the person that you did not read it.',
  too_large: 'The file is too large for Knowledge, so it was not fetched. Tell the person that you did not read it.',
  empty: 'The file is empty.',
}

export const readTicketFileTool = defineSpecsTool(
  'read_ticket_file',
  async (deps, input, ctx) => {
    const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => ticketToolsOn(deps, ctx, o.id))
    if (orgs.length === 0) throw new McpToolFailure('feature_disabled', TICKET_COMMENTS_OFF, { flag: TRACKER_COMMENTS_FLAG })
    const { org, hit } = await findOne(deps, ctx, orgs, 'read_ticket_file', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
    if (!deps.app.flags.isEnabled('specs.knowledge', { orgId: org.id, userId: ctx.principal.userId })) throw new McpToolFailure('feature_disabled', 'Knowledge files are turned off for now in this organisation.', { flag: 'specs.knowledge' })
    if (ctx.principal.clientId === SPECS_AGENT_CLIENT_ID) await checkTurnWrite(deps, ctx, { orgId: org.id, projectId: hit.id })
    else requireCodingAgentWrites(deps, ctx, org)
    const tracker = await inOrg(deps, ctx, org, 'read_ticket_file', async (tx) => {
      await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId: hit.id })
      if (!(await mayManageKnowledge(tx, ctx.principal.userId, hit.id))) throw new McpToolFailure('forbidden', `Your role in ${hit.key} does not allow adding knowledge, so the file was not fetched: an Editor, Admin or Owner can.`)
      return (await chosenTracker(tx, hit, input)).row
    })
    const app = deps.app
    try {
      const { added, ...file } = await bringFile(
        { db: app.db, objects: app.objects, connections: app.knowledgeConnections, knowledge: knowledgeContextOf(deps, ctx) },
        org.id,
        { trackerId: tracker.id, ticket: ticketKeyIn(tracker.kind, input.ticket), file: input.file },
        { userId: ctx.principal.userId, meta: ctx.meta },
        ctx.signal,
      )
      const state = file.status === 'ready' ? 'read it with read_knowledge_file' : file.status === 'processing' || file.status === 'uploading' ? 'it is being read; read_knowledge_file has its text after a moment' : file.status === 'held' ? 'a person must look at personal data in it before anybody can read it' : 'it could not be read'
      return { result: { added, file }, text: `${added ? 'Added to' : 'Already in'} the knowledge of ${hit.key} as file ${file.fileId}: ${state}. Nothing changed in ${trackerName(tracker.kind)}.` }
    } catch (err) {
      if (err instanceof TicketFileRefused) {
        throw new McpToolFailure(err.problem === 'not_there' ? 'not_found' : err.problem === 'too_large' ? 'too_large' : 'invalid_input', REFUSED[err.problem], { reason: err.problem, ...(err.max === undefined ? {} : { max: err.max }) })
      }
      const problem = connectionProblem(err)
      if (!problem) throw err
      if (problem instanceof ConnectionProblem && problem.detail === TOO_LARGE) throw new McpToolFailure('too_large', REFUSED.too_large, { reason: 'too_large' })
      if (tracker.connectionId && !NOT_THE_CONNECTION.has(problem.code)) await noteConnection(app.knowledgeConnections, org.id, tracker.connectionId, problem.code)
      throw new McpToolFailure('unavailable', `${trackerName(tracker.kind)} did not give the file. Try once more later, or ask the person to upload it to Knowledge.`, { reason: problem.code })
    }
  },
  { timeoutMs: TIMEOUT_MS },
)
