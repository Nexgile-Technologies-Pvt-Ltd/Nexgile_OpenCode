/**
 * What a platform service asks a runner for costs money, or not (CTL-1). A call that starts such work is refused at the end of a budget, before it leaves:
 * the last look on this side, after the friendly one where the work was asked for, and the only one for a runner whose image is older than budgets.
 *
 * The table names every channel of `PLATFORM_SERVICES`: a new one does not compile until somebody says what it is.
 */
import type { Db } from '@nexgile/db'
import type { SpendWork } from '@nexgile/platform-client'
import type { PLATFORM_SERVICES, PlatformCallActingFor, PlatformService } from '@nexgile/platform-client/internal'
import { RunnerCallError, type RunnerCalls } from '../runners/call-runner.ts'
import type { BudgetService } from './budgets.ts'

/** Null: it asks no model, or it goes into work that asks by itself. */
type SpendingTable = { readonly [S in PlatformService]: Readonly<Record<(typeof PLATFORM_SERVICES)[S]['channels'][number], SpendWork | null>> }

export const SPENDING: SpendingTable = {
  test: {
    'test:echo': null,
  },
  'source-oauth': {
    'oauth:completeHosted': null,
    'cloud-workspace:list-sources': null,
  },
  'privacy-export': {
    'sessions:get': null,
    'sessions:export': null,
  },
  'specs-agent': {
    'workspaces:get': null,
    'specs:runAgentJob': 'specs',
    'specs:cancelAgentJob': null,
    'specs:agentChatSend': 'specs',
    'specs:agentChatCancel': null,
    'specs:agentChatSteer': null,
    'specs:agentChatLimits': null,
    'specs:agentChatHelperStop': null,
    'specs:runTestExecution': 'specs',
    'specs:cancelTestExecution': null,
    'specs:testExecutionEvidence': null,
    'specs:releaseTestExecutionEvidence': null,
    'specs:closeTestRun': null,
    'specs:agentWebOpen': null,
    'specs:testAccountsFile': null,
    'codeReading:open': null,
    'codeReading:status': null,
    'codeReading:search': null,
    'codeReading:again': null,
    'codeRelease:open': null,
    'codeRelease:status': null,
    'codeRelease:search': null,
    'codeRelease:compare': null,
    'codeHistory:lines': null,
    'codeHistory:merged': null,
    'security:surveyRepository': null,
    'security:readCode': null,
  },
  'code-index': {
    'workspaces:get': null,
    'codebaseIndex:status': null,
    'codebaseIndex:refresh': null,
    'codebaseIndex:search': null,
    'codebaseIndex:apiCalls': null,
    'codebaseIndex:pack': null,
    'codebaseIndex:packRead': null,
    'codeGraph:uses': null,
    'codeGraph:reach': null,
    'codeGraph:settingTables': null,
    'codeGraph:flagReads': null,
    'codeGraph:unused': null,
    'codeGraph:jobs': null,
  },
  handoff: {
    'workspaces:get': null,
    'threads:startWorkItemThread': 'cloud_run',
    'threads:stopThread': null,
    'threads:getProject': null,
    'threads:sendToThread': 'cloud_run',
  },
  // CLI-5: a chat that arrives takes no step by itself
  'chat-moves': { 'chatMoves:prepare': null, 'chatMoves:take': null, 'chatMoves:drop': null, 'chatMoves:look': null, 'chatMoves:give': null, 'chatMoves:gone': null },
  publications: { 'publications:make': null, 'publications:piece': null },
  // CLI-8, EVR-4: the answer or the message of a person who sees the chat or thread, which goes on with it as after one in the app
  'all-work': { 'allWork:answer': 'thread', 'allWork:tell': 'thread' },
  // SHW-4: a message or an answer of somebody with whom the chat was shared goes into it as words in the app do. The chat asks for their budget before its
  // turn, keeps the words and says so. Refused here they would wait for a workspace that runs
  'shared-chats': { 'sharedChats:follow': null, 'sharedChats:look': null, 'sharedChats:say': null, 'sharedChats:answer': null },
  // SHW-2: a visitor's comment is work for the thread of the app, at the cost of who shared it
  previews: { 'previews:describe': null, 'previews:apps': null, 'previews:start': null, 'previews:comment': 'thread', 'previews:link': null },
  // SHW-6: an editor is a person's own work, without a model
  'web-editor': { 'webEditor:open': null, 'webEditor:state': null, 'webEditor:close': null },
  // EVR-1: an answer to a message on a phone goes to the thread as the person's own message, and the agent works on
  push: {
    'workspaces:get': null,
    'threads:getWait': null,
    'threads:answerWait': 'thread',
  },
  // DOR-4, CLI-2: a yes from a chat program or the terminal lets the thread go on, which it does with its own budget
  'cowork-chat': { 'workspaces:get': null, 'threads:answerOutsideAsk': 'thread' },
  // AUT-8: words for the coordinator of a workstream, and a yes to the threads that it suggests
  'cowork-workstreams': { 'workspaces:get': null, 'threads:outsideWorkstream': 'thread' },
  'cowork-doors': {
    'workspaces:get': null,
    'threads:startOutsideThread': 'thread',
    'threads:sendToOutsideThread': 'thread',
    'threads:readOutsideThread': null,
    'threads:stopThread': null,
    'threads:getProject': null,
  },
  skills: {
    'workspaces:get': null,
    'skills:exportBundle': null,
    'skills:syncLibrary': null,
  },
  'thread-machines': {
    'machine:hold': null,
    'machine:release': null,
    'machine:load': null,
    'machine:thread': null,
    'machine:home': null,
  },
  // The build runs the commands of the environment, and no agent
  environments: {
    'workspaces:get': null,
    'environmentBuild:start': null,
    'environmentBuild:status': null,
    'environmentBuild:stop': null,
  },
  'task-starts': {
    'workspaces:get': null,
    'automations:startTasks': 'automation',
    // a script says whether a run begins, and no model is asked
    'automations:checkStarts': null,
  },
}

/** The kind of work that a call starts, or null when it costs nothing. */
export function workOfCall(service: string, channel: string): SpendWork | null {
  const channels: Readonly<Record<string, SpendWork | null>> | undefined = Object.hasOwn(SPENDING, service) ? SPENDING[service as PlatformService] : undefined
  return channels && Object.hasOwn(channels, channel) ? (channels[channel] ?? null) : null
}

/** AUT-8: a look at a workstream, where it lives, and a pause cost nothing. */
const COSTS_NOTHING = new Set(['list', 'lives', 'asks', 'pause'])
const isFree = (channel: string, [, request]: readonly unknown[]): boolean => channel === 'threads:outsideWorkstream' && COSTS_NOTHING.has((request as { do?: string } | undefined)?.do ?? '')

/** Studio's assistant, the automatic review of pull requests and the searches of repositories use the channels of the agent of Specs. */
const workOfAgent = (kind: string | undefined): SpendWork => (kind === 'studio_agent' ? 'studio' : kind === 'review_agent' ? 'review' : kind === 'search_agent' ? 'scan' : 'specs')

/** `detail` of the refusal. */
export const BUDGET_ENDED = 'budget_ended'

/** The same calls, without those that would begin work at the end of a budget. */
export function withBudgets(calls: RunnerCalls, o: { db: Db; budgets: Pick<BudgetService, 'on' | 'endFor'> }): RunnerCalls {
  async function mayStart(orgId: string, workspaceId: string, work: SpendWork, actingFor: PlatformCallActingFor): Promise<void> {
    const end = await o.db.withOrg(
      orgId,
      async (tx) => {
        let userId = 'userId' in actingFor ? actingFor.userId : null
        if ('automation' in actingFor && /^[0-9a-f-]{36}$/i.test(actingFor.automation)) {
          const [automation] = await tx.named('spend.call_automation')<{ userId: string | null }>`select run_as_user_id::text as "userId" from automations where org_id = ${tx.orgId} and id = ${actingFor.automation}::uuid`
          userId = automation?.userId ?? null
        }
        const [workspace] = work === 'specs' ? await tx.named('spend.call_workspace')<{ kind: string }>`select kind from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}` : []
        return o.budgets.endFor(tx, { userId, work: work === 'specs' ? workOfAgent(workspace?.kind) : work })
      },
      { name: 'spend.call' },
    )
    if (end) throw new RunnerCallError('refused', end.scope === 'organization' ? 'The budget of the organisation is used up.' : 'The budget of the person is used up.', BUDGET_ENDED)
  }
  return {
    ...calls,
    callRunner: async (target, channel, args, opts) => {
      const work = isFree(channel, args) ? null : workOfCall(opts.service, channel)
      if (work && o.budgets.on(target.orgId)) await mayStart(target.orgId, target.workspaceId, work, opts.actingFor)
      return calls.callRunner(target, channel, args, opts) as Promise<never>
    },
  }
}
