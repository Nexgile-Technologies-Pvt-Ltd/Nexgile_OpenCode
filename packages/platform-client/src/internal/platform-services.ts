/**
 * The platform services that may call a cloud runner, and what each may do there (PLT-15 step 8).
 *
 * A platform service (for example the specs agent) calls a runner with PLT-15's `callRunner`, which
 * refuses a channel outside the service's entry before any network call. The runner (RUN-01) checks
 * the same map: a `platform:<service>` token whose service is not here is refused at the handshake,
 * and a known service may call only its `channels` and receives only its `pushes`.
 *
 * Each issue that needs a platform call adds or extends its own entry in its own change:
 * `specs-agent` (SAG-01, SAG-08, SAG-09), `skills` (SAG-03), `code-index` (SAG-07), `handoff`
 * (HND-02), `privacy-export` (OPS-07) and `source-oauth` (WEB-16). `test`, `source-oauth` and `privacy-export` ship
 * now; `specs-agent`, `code-index`, `handoff` and `skills` came with their issues.
 *
 * Browser-safe: no Node imports.
 */

export interface PlatformServiceEntry {
  /** Runner channels the service may call. */
  readonly channels: readonly string[]
  /** Runner pushes the service may receive. */
  readonly pushes: readonly string[]
}

export const PLATFORM_SERVICES = {
  /** Used only by tests (PLT-15 step 8, RUN-01). */
  test: { channels: ['test:echo'], pushes: ['test:tick'] },
  /**
   * Hosted source sign-in (WEB-16): the callback hands the provider's code to the runner that started the sign-in,
   * and the sources route lists a workspace's sources for SAG-04's picker.
   */
  'source-oauth': { channels: ['oauth:completeHosted', 'cloud-workspace:list-sources'], pushes: [] },
  /**
   * Data exports (OPS-07): the export job lists a workspace's sessions and exports each one as a session bundle the
   * desktop app imports, acting for the person who asked for the export. Both channels only read.
   */
  'privacy-export': { channels: ['sessions:get', 'sessions:export'], pushes: [] },
  /**
   * Specs agent jobs (SAG-01): platform-api reads the runner's one local workspace id (`workspaces:get`), starts one
   * hidden Explore turn per job and stops it on cancel; the answer comes back as `specs:agentJobFinished`. SAG-08 and
   * SAG-09 extend this entry, TST-4's test agent runs a run's executions through it (one turn each, its evidence
   * read in parts, then released), AGT-8 adds `specs:agentWebOpen` (one web page for the agent's web tools), and AGT-9
   * `specs:agentChatSteer` (a message the person sent while the answer streams, into its turn). #1346 adds
   * `specs:agentChatLimits` (more time and cost for a turn whose agent took a skill that needs them), and LIV-3
   * `specs:agentChatHelperStop` (one helper of a turn ends). RPO-5.1 opens the
   * project's repositories that are read on demand (`codeReading:*`), RPO-10 the code of its releases (`codeRelease:*`).
   * DBR-3.2 asks which commits changed the lines a rule rests on (`codeHistory:lines`). PAS-1 asks what was merged into the
   * default branch of a repository (`codeHistory:merged`). SCN-2 asks what a repository holds before agents search it
   * for weaknesses, and for the files that they name (`security:surveyRepository`, `security:readCode`).
   */
  'specs-agent': {
    channels: [
      'workspaces:get',
      'specs:runAgentJob',
      'specs:cancelAgentJob',
      'specs:agentChatSend',
      'specs:agentChatCancel',
      'specs:agentChatSteer',
      'specs:agentChatLimits',
      'specs:agentChatHelperStop',
      'specs:runTestExecution',
      'specs:cancelTestExecution',
      'specs:testExecutionEvidence',
      'specs:releaseTestExecutionEvidence',
      'specs:closeTestRun',
      'specs:agentWebOpen',
      'specs:testAccountsFile',
      'codeReading:open',
      'codeReading:status',
      'codeReading:search',
      'codeReading:again',
      'codeRelease:open',
      'codeRelease:status',
      'codeRelease:search',
      'codeRelease:compare',
      'codeHistory:lines',
      'codeHistory:merged',
      'security:surveyRepository',
      'security:readCode',
    ],
    pushes: ['specs:agentJobFinished', 'specs:agentChatEvent', 'specs:testExecutionFinished'],
  },
  /**
   * The hosted code index (SAG-07): platform-api reads the runner's one local workspace id (`workspaces:get`), each
   * repository's index status, refreshes it after a push to the default branch (or rebuilds it) and searches it for
   * agent jobs. DBR-4 adds `codeGraph:uses`: what uses a table or a routine, for people; IMP-1
   * `codeGraph:reach`: what a change reaches, for impact reports; DBR-2 `codeGraph:settingTables`: tables that look like
   * settings; DBR-5 `codeGraph:flagReads`: where the code reads feature flags; IMP-4 `codebaseIndex:apiCalls`: who calls the
   * routes of an API; DBR-8 `codeGraph:unused`: code that is probably never used; DBR-6 `codeGraph:jobs`: its batch jobs
   * with the files that they read and write; WIS-1 `codebaseIndex:pack` and `codebaseIndex:packRead`: the index as a file that
   * the platform keeps. Nothing is pushed back.
   */
  'code-index': { channels: ['workspaces:get', 'codebaseIndex:status', 'codebaseIndex:refresh', 'codebaseIndex:search', 'codebaseIndex:apiCalls', 'codebaseIndex:pack', 'codebaseIndex:packRead', 'codeGraph:uses', 'codeGraph:reach', 'codeGraph:settingTables', 'codeGraph:flagReads', 'codeGraph:unused', 'codeGraph:jobs'], pushes: [] },
  /**
   * Run in cloud (HND-02): platform-api reads the runner's one local workspace id (`workspaces:get`), starts a work
   * item's thread acting for the person who asked, stops it (Stop on the run), and reads its project again when an
   * answer was lost. A person who presses **Try now** while a thread waits to ask its AI model again has it told so
   * (`threads:sendToThread`). No channel here merges a pull request (`threads:prAction` is not in it): a person merges on
   * GitHub. The thread's changes come back as the runner event `work_item_thread.changed`, not as pushes.
   */
  handoff: { channels: ['workspaces:get', 'threads:startWorkItemThread', 'threads:stopThread', 'threads:getProject', 'threads:sendToThread'], pushes: [] },
  /**
   * Work that starts outside the app (DOR-1): the API, other AI tools, chat programs, comments and the terminal. platform-api
   * reads the runner's one local workspace id (`workspaces:get`), starts a thread for a person, gives it their later messages, stops
   * it, and reads its project again when an event was lost. Nothing here answers an approval, raises a budget or merges
   * (`threads:cardAction`, `threads:answerBudget` and `threads:prAction` are not in it): that stays with a person in the app. The
   * thread's changes come back as the runner event `outside_thread.changed`.
   */
  'cowork-doors': { channels: ['workspaces:get', 'threads:startOutsideThread', 'threads:sendToOutsideThread', 'threads:readOutsideThread', 'threads:stopThread', 'threads:getProject'], pushes: [] },
  /**
   * What a person presses in a chat program (DOR-4) or in the terminal (CLI-2): the yes or no to something that a thread from outside asks to approve. platform-api has
   * checked that this person may approve in this workspace. The runner takes only what was shown whole, and never a merge. This service
   * starts nothing and reads no thread: `cowork-doors` does.
   */
  'cowork-chat': { channels: ['workspaces:get', 'threads:answerOutsideAsk'], pushes: [] },
  /**
   * Workstreams that live in a channel of a chat program (AUT-8): platform-api says where a workstream lives, hands over what people write there, and asks
   * for what one of its threads waits. It has checked before that this person may do so in the app, and nothing here answers an approval: `cowork-chat`
   * does. What the workstream comes to is told by the runner event `workstream.news`.
   */
  'cowork-workstreams': { channels: ['workspaces:get', 'threads:outsideWorkstream'], pushes: [] },
  /**
   * The Skills Library (SAG-03): platform-api reads the runner's one local workspace id (`workspaces:get`), exports a
   * global, workspace or project skill as the library's tar for a person publishing it (`skills:exportBundle`), and has the
   * runner load the library again after a change (`skills:syncLibrary`). Nothing is pushed back.
   */
  skills: { channels: ['workspaces:get', 'skills:exportBundle', 'skills:syncLibrary'], pushes: [] },
  /**
   * Machines of threads (MCH-1): the workspace stands still for the moment in which its volume is copied (`machine:hold`)
   * and goes on (`machine:release`). The card of a thread asks what of its machine is in use (`machine:load`). MCH-2 hands on
   * what a workspace and the machines of its threads say to each other (`machine:thread`, `machine:home`). Nothing is pushed back.
   */
  'thread-machines': { channels: ['machine:hold', 'machine:release', 'machine:load', 'machine:thread', 'machine:home'], pushes: [] },
  /**
   * Environments (MCH-3): platform-api starts the build of an environment on the machine that it made for it, asks how far
   * it is and ends it. The runner answers these for that kind of workspace only. Nothing is pushed back.
   */
  environments: { channels: ['workspaces:get', 'environmentBuild:start', 'environmentBuild:status', 'environmentBuild:stop'], pushes: [] },
  /**
   * Preview addresses (SHW-1, SHW-2): platform-api asks which apps answer, and whose they are, before it makes an address
   * for one. When a visitor comes to an app that does not run, it asks the runner to start it as it was started before:
   * the runner keeps the command, nobody else says it. It hands over a visitor's comment for the app's chat, as a message
   * from outside, and the address for the text of a thread's pull request. What a visitor asks of the app itself goes over
   * HTTP with a token of its own (preview-calls.ts).
   */
  previews: { channels: ['previews:describe', 'previews:apps', 'previews:start', 'previews:comment', 'previews:link'], pushes: [] },
  /**
   * The editor in the browser (SHW-6): platform-api starts, asks about and ends the editor of the one person who asked it, after it checked that they
   * may write in the workspace, and hands over what it keeps of their settings. The page itself goes over HTTP like an app's (preview-calls.ts).
   */
  'web-editor': { channels: ['webEditor:open', 'webEditor:state', 'webEditor:close'], pushes: [] },
  /**
   * Chats that move here from a person's computer (CLI-5): platform-api asks which commits the workspace has, has the runner
   * make the chat from the file that the person sent, and take away what a move that did not end has made. Nothing here
   * reads a chat. The runner makes a chat once for each move, for the person who sent it.
   */
  'chat-moves': { channels: ['chatMoves:prepare', 'chatMoves:take', 'chatMoves:drop', 'chatMoves:look', 'chatMoves:give', 'chatMoves:gone'], pushes: [] },
  /**
   * Creations with an address (SHW-3): platform-api has the page of a creation made for the person who publishes it, and reads it piece by
   * piece. It changes nothing in the workspace, and nothing there can publish by itself.
   */
  publications: { channels: ['publications:make', 'publications:piece'], pushes: [] },
  /**
   * The list of all work (CLI-8): a person's answer to what a chat or a thread asks, given in the list. The runner takes it only for what the
   * chat still asks, and only for what the list shows whole: a question in words, a command, a call of a connected program.
   */
  'all-work': { channels: ['allWork:answer', 'allWork:tell'], pushes: [] },
  /**
   * One chat shared alone (SHW-4): `follow` and `look` act for whoever shares it, who works in the workspace. `say` and `answer` act for somebody
   * without a place there: their token names the one chat, and the runner refuses every other (`packages/protocol/src/one-chat.ts`).
   */
  'shared-chats': { channels: ['sharedChats:follow', 'sharedChats:look', 'sharedChats:say', 'sharedChats:answer'], pushes: [] },
  /**
   * Starts of tasks from outside (AUT-1): platform-api reads the runner's one local workspace id (`workspaces:get`) and hands over what
   * came in for its tasks, such as a message to a task's address, acting for the owner of the workspace who allowed it. Each start has an
   * id, and the runner runs it once. It can start nothing but a task that the workspace has, with the permission mode that the task
   * has. How a run stands comes back as the runner event `task_start.changed`, not as a push. Before that it may ask a script of the workspace whether a message
   * starts a run at all (AUT-4), which runs in the sandbox and changes nothing.
   */
  'task-starts': { channels: ['workspaces:get', 'automations:startTasks', 'automations:checkStarts'], pushes: [] },
  /**
   * Messages on phones and computers (EVR-1): platform-api asks what a thread waits for when it sends the message about it, and
   * hands on which of the two suggested answers the person pressed there. Neither channel allows a command, a file or a secret:
   * those are approved in the app.
   */
  push: { channels: ['workspaces:get', 'threads:getWait', 'threads:answerWait'], pushes: [] },
} as const satisfies Record<string, PlatformServiceEntry>

export type PlatformService = keyof typeof PLATFORM_SERVICES

/**
 * The entry of a service, or undefined when there is none. Looks at the map's own keys only, so a
 * name such as `constructor` or `__proto__` never matches something inherited from `Object`.
 */
export function platformServiceEntry(service: string): PlatformServiceEntry | undefined {
  return Object.prototype.hasOwnProperty.call(PLATFORM_SERVICES, service)
    ? (PLATFORM_SERVICES as Record<string, PlatformServiceEntry>)[service]
    : undefined
}
