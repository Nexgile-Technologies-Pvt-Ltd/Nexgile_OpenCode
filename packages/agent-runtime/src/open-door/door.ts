/**
 * The open door (ADK-7): an agent that was made with another kit uses the reads and actions of an area, and each call takes the way of the
 * gateway. So the same stops, policies, limits, approvals and records hold for it as for an agent that the Runtime runs itself.
 *
 * The agent is an agent of a package, like every other: its file names the tools that it may use. What is different is where it thinks:
 * outside. The door does not know its model, its instructions or its steps, and promises nothing about them.
 *
 * This file knows nothing about MCP. `./mcp.ts` puts it behind an MCP server.
 */
import type { NamedChoices } from '../connection-choices/index.ts'
import { toolNeedsPerson } from '@nexgile/agent-spec/changes'
import { isOfRunPerson, parseExpression } from '@nexgile/agent-spec/expr'
import { jsonSchemaOf, whyNotInUse, withoutPerson, type Action, type AgentPackage, type Read } from '@nexgile/agent-spec/schema'
import { isNothing, saidOfNothing, toolNames } from '../agent-step/index.ts'
import type { HidesInName } from '../content-checks/index.ts'
import { type ActionGateway, type ActionResult, type ApprovalState, AT_WORK, type Clock, type Json, type JsonObject, type RunScope, type ToolRef } from '../contracts/index.ts'
import { holdsByActive } from '../gateway/index.ts'
import { inputDigest, spelled } from '../ledger/key.ts'
import { RUNTIME_FULL } from '../store/whole-room.ts'

/** An agent of another kit, as its area knows it. */
export interface OutsideAgent {
  areaId: string
  /** The name of its package. */
  package: string
  agentId: string
  /** The workflow whose cases it works on: its agent step is done outside. */
  workflowId: string
  /** The access key that it showed. Its runs count as started by this key. */
  keyId: string
}

/** The release that an outside agent works with now. */
export interface DoorRelease {
  /** Its id in the area. */
  id: string
  digest: string
  pkg: AgentPackage
  /** Today in the time zone of the area, as `2027-01-31`: an entry holds from a day until a day. */
  today: string
}

/** The run that the calls of one case belong to. */
export interface DoorRun {
  scope: RunScope
  /** What the reads of this run have seen so far. An action rests on all of it. */
  observationIds: string[]
  /** The agent named no case, so this run is for one call alone. */
  isOfOneCall: boolean
  /** It is closed, or its time was over. Nothing is done for it any more. */
  isOver: boolean
}

/** A request that waits for a person, as the approvals keep it. */
export interface WaitingRequest {
  state: ApprovalState
  scope: RunScope
  requestKey: string
  actionId: string
  input: JsonObject
  observationIds: string[]
}

/** The runs of outside agents. One case of one agent has one open run at a time. */
export interface DoorRuns {
  /**
   * The open run of this agent for the case, or a new one. Without a case, each call gets a run and a case of its own.
   *
   * - Repeat: the same agent and case give the same run, as long as it is open. Two calls at the same moment get the same one.
   * - Restart: the run is there.
   *
   * Null: the case belongs to a run that is not this agent's, such as one that the Runtime itself works on. Only then: an agent that hears
   * "taken" takes another id for its case, and that helps with nothing else. `overBudget`: a budget of the area lets no new run begin now,
   * in one sentence. `runtime_full`: the storage of the whole Runtime is full. A case that is open goes on.
   *
   * `connections`: with which of several connections of the area a new run works. `wrongChoice`: it cannot be, and nothing has begun. An open run keeps
   * what it has, and whoever names another choice for it is refused.
   */
  open(agent: OutsideAgent, release: DoorRelease, caseId: string | null, connections?: NamedChoices): Promise<DoorRun | { overBudget: string } | { wrongChoice: string } | 'runtime_full' | null>
  /** A read of this run gave an observation. */
  saw(scope: RunScope, observationId: string): Promise<void>
  /**
   * The run of this agent with this id, open or over. Null: there is none, or it belongs to somebody else. An open run whose time is over
   * is ended first, so nobody uses a yes for it that came in time.
   */
  find(agent: OutsideAgent, runId: string): Promise<DoorRun | null>
  /** Nothing more comes for this run. Repeat: a run that is over stays as it is. */
  close(scope: RunScope): Promise<void>
  /** The agent says that its case is done: its open run ends. False: no run of this agent was open for the case. */
  closeCase(agent: OutsideAgent, caseId: string): Promise<boolean>
  /**
   * The digest of the release of the open run of this agent for the case: its calls are checked by this release, also when a newer one is
   * active by now. Null: nothing is open for the case, or its time is over, so the next call begins a new run with the active release.
   */
  releaseOf(agent: OutsideAgent, caseId: string): Promise<string | null>
  /** Which of these names a request for an action of this run has already. Null: none of them. */
  asked(scope: RunScope, requestKeys: readonly string[]): Promise<string | null>
}

export interface DoorParts {
  gateway: ActionGateway
  /**
   * The release that an agent works with: the active one of its package, or with `digest` the one of an open case that began before.
   * Null: the agent has no door in its area any more, or its package has no active release. With `digest`: the area does not have this
   * release of the package any more.
   */
  release(agent: OutsideAgent, digest?: string): Promise<DoorRelease | null>
  runs: DoorRuns
  /** Null: there is no such approval in the area. */
  waiting(areaId: string, approvalId: string): Promise<WaitingRequest | null>
  /**
   * From the digest of an input to digests that nobody can guess who has only a copy of the database: the agent writes true values, and the
   * area may hide some of them (SHP-3). The first is for a new request. Behind it are all that an earlier call may have got: with an older
   * key of the Runtime, or from a version that had none for this.
   */
  keyed(digest: string): readonly [string, ...string[]]
  /** Whether the area hides something that stands in the id of a case. */
  hidesInName: HidesInName
  clock: Pick<Clock, 'now'>
}

/** A tool as an outside agent sees it: a read or an action of the package, with the words of the package. */
export interface DoorTool {
  /** The name over the wire. The id of the entry, or `read.<id>` and `action.<id>` when a read and an action share one. */
  name: string
  ref: ToolRef
  title: string
  description: string
  /** The schema of the input, as the package has it. */
  input: JsonObject
  /**
   * The key of this action names something of its run, such as `${run.caseId}`: it is done once for each case. Without a case id each
   * call would be a case of its own, and the same call a second time would be done a second time. So it is refused then.
   */
  needsCase: boolean
}

/**
 * What a call gives. It is the result of the gateway in words for a program that we did not write.
 *
 * - `done`: it happened. `receipt` is its number in the ledger, or of what was seen.
 * - `refused`: a rule said no, and this call did nothing. `message` says what helps to go on.
 * - `waits_for_approval`: a person has to say yes. Ask with `approvalId` later; nothing is held open until then.
 * - `needs_access`: a person has to connect their account first, or to answer what the business system asks before it does the work.
 * - `failed`: proven that this call did nothing. It can be asked again.
 * - `not_known_yet`: it could not be checked now. An earlier call for the same may have done it, and after an error inside the door this
 *   call may have: only the same call again, later, says how it stands. It never means that nothing happened. The server of the protocol
 *   says it too for a call that is not over in time (`takes_long`, `mcp.ts`): its work goes on.
 * - `unknown`: nobody can say whether it happened. A person looks. The same call again later says how it ended, and sends nothing again.
 */
export type DoorAnswer =
  | { state: 'done'; output: Json; receipt: string; notes?: string[] }
  | { state: 'refused'; code: string; message: string; notes?: string[] }
  | { state: 'waits_for_approval'; approvalId: string; message: string }
  | { state: 'needs_access'; message: string }
  | { state: 'failed'; code: string; message: string; notes?: string[] }
  | { state: 'not_known_yet'; code: string; message: string }
  | { state: 'unknown'; message: string }

/** The answer when the door itself says no, before anything reaches the gateway. */
const noDoor = (): DoorAnswer => ({ state: 'refused', code: 'not_valid', message: 'This agent has no access here now.' })
/** The same words as for a tool that is there and not named for this agent: nobody learns from the answer what else the package has. */
const notNamed = (tool: string): DoorAnswer => ({ state: 'refused', code: 'not_named', message: `There is no tool "${tool}" for you.` })

/** For an action that is done once for each case, when the call names none. The program around the agent has to change, not the agent. */
export const NEEDS_CASE = 'This is done once for each case, and this call names no case. This call did nothing. The program that calls these tools has to send the id of the case with each request.'

/** For the id of a case in which the area would hide something: lists show it to people who may not see values. */
export const HIDDEN_IN_CASE = 'The id of this case holds something that the rules of this area hide, such as the number of an account, and everybody who sees the list of cases could read it. This call did nothing. The program that calls these tools has to name the case in another way, such as with the number of the letter.'

/**
 * What is added to the words of the gateway when it could not check. Its own words say that nothing was done now, and an agent that asked
 * before must not read that as "it did not happen".
 */
export const MAY_HAVE_HAPPENED = 'If you asked for the same before, it may have happened then. Only the same call again says how it stands: it is done at most once.'

/** The longest id of a case that an agent may send. */
export const MOST_CASE_ID = 200
/** A case id is one line of text that can be printed. How it is spelled does not matter, as for the key of a case that a workflow makes (`spelled`). */
export function isCaseId(text: string): boolean {
  return text.length > 0 && text.length <= MOST_CASE_ID && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(text) && text.trim() === text && spelled(text) !== ''
}

export class OpenDoor {
  constructor(private readonly parts: DoorParts) {}

  /**
   * What this agent may use now: the reads and actions that its file names, that are approved and hold today, and that need no person for
   * whom they are done. An agent that only reads gets no action. Empty when it has no door any more.
   *
   * `caseId`: the case that the program around the agent named. While a run of it is open, the tools are those of the release of that
   * run, with their fields of then: the gateway checks each call of the case by that release. What the active release does not name for
   * the agent any more is left out.
   */
  async tools(agent: OutsideAgent, caseId: string | null = null): Promise<DoorTool[]> {
    const releases = await this.releasesOf(agent, caseId)
    return releases ? toolsOf(agent, releases) : []
  }

  /**
   * The active release, and the one that the calls of this case are checked by (`own`): the release of its open run, or with `digest`
   * the release of this digest. Null: the agent has no door.
   */
  private async releasesOf(agent: OutsideAgent, caseId: string | null, digest?: string): Promise<{ active: DoorRelease; own: DoorRelease } | null> {
    const active = await this.parts.release(agent)
    if (!active) return null
    const ofCase = digest ?? (caseId !== null && isCaseId(caseId) ? await this.parts.runs.releaseOf(agent, spelled(caseId)) : null)
    if (ofCase === null || ofCase === active.digest) return { active, own: active }
    // when the release of the run is not there any more, the gateway says so at the call. Until then the agent sees what a new case would
    return { active, own: (await this.parts.release(agent, ofCase)) ?? active }
  }

  /** A case that is open under such an id goes on: it began before the area hid this, or before anybody looked. */
  private async isNewWithHidden(agent: OutsideAgent, caseId: string, release: string): Promise<boolean> {
    return (await this.parts.hidesInName(agent.areaId, caseId, release)) && (await this.parts.runs.releaseOf(agent, spelled(caseId))) === null
  }

  /**
   * One call of a tool. `caseId` null: the call is a case of its own.
   *
   * - Repeat: the same tool with the same input in the same case is the same request. An action is not done twice: the first result comes back.
   * - Cancel: as the gateway says. Before the call to the business system nothing happens.
   */
  async call(agent: OutsideAgent, call: { tool: string; input: JsonObject; caseId: string | null; /** What the program around the agent has chosen (`../connection-choices`). Never the agent. */ connections?: NamedChoices }, signal?: AbortSignal): Promise<DoorAnswer> {
    const releases = await this.releasesOf(agent, call.caseId)
    if (!releases) return noDoor()
    const named = (among: { active: DoorRelease; own: DoorRelease }): DoorTool | undefined => toolsOf(agent, among).find(({ name }) => name === call.tool)
    // before a run begins: the agent has the tool in the release of its open case, or in the active one, with which a new run would begin
    const known = named(releases) ?? (releases.own === releases.active ? undefined : named({ active: releases.active, own: releases.active }))
    if (!known) return notNamed(call.tool)
    if (call.caseId !== null && !isCaseId(call.caseId)) return { state: 'refused', code: 'bad_input', message: `The id of a case is one line of at most ${MOST_CASE_ID} characters.` }
    // before a run begins: a call without a case would be a case of its own, and a second call a second case with a second key
    if (call.caseId === null && known.needsCase) return { state: 'refused', code: 'bad_input', message: NEEDS_CASE }
    if (call.caseId !== null && (await this.isNewWithHidden(agent, call.caseId, releases.active.digest))) return { state: 'refused', code: 'bad_input', message: HIDDEN_IN_CASE }
    const run = await this.parts.runs.open(agent, releases.active, call.caseId === null ? null : spelled(call.caseId), call.connections)
    if (!run) return { state: 'refused', code: 'case_taken', message: 'Somebody else works on the case with this id. Take another id for yours.' }
    if (run === 'runtime_full') return { state: 'refused', code: run, message: RUNTIME_FULL.message }
    if ('wrongChoice' in run) return { state: 'refused', code: 'choice_wrong', message: run.wrongChoice }
    if ('overBudget' in run) return { state: 'refused', code: 'budget_over', message: run.overBudget }
    // The gateway checks by the release of the run that the call got. That is the one looked at above, unless the run began or ended in between
    const ofRun = run.scope.releaseDigest === releases.own.digest ? releases : await this.releasesOf(agent, call.caseId, run.scope.releaseDigest)
    const tool = ofRun ? named(ofRun) : undefined
    if (!tool) return notNamed(call.tool)
    const [newest, ...earlier] = requestKeysOf(tool.ref, call.input, this.parts.keyed)
    // a read gives a new answer each time, and a run of one call has no earlier one
    const isRepeatable = tool.ref.kind === 'action' && !run.isOfOneCall && earlier.length > 0
    const requestKey = (isRepeatable ? await this.parts.runs.asked(run.scope, [newest, ...earlier]) : null) ?? newest
    const result = await this.parts.gateway.act({ scope: run.scope, requestKey, tool: tool.ref, input: call.input, agentId: agent.agentId, accessKey: agent.keyId, forPerson: null, observationIds: [...run.observationIds] }, signal)
    if (result.kind === 'done' && tool.ref.kind === 'read') await this.parts.runs.saw(run.scope, result.receipt)
    // a call without a case is over with its answer, unless a person still has to decide about it, or an agent of another platform works on it
    if (run.isOfOneCall && result.kind !== 'waiting' && result.kind !== 'needs_access' && !isWithOther(result)) await this.parts.runs.close(run.scope)
    return answerOf(result, isNothing(tool.ref, result) ? saidOfNothing(call.input) : null)
  }

  /**
   * How an approval stands that an earlier call was told to wait for. When the person has said yes, this call does the action and gives
   * its result: nothing else would do it, because nobody keeps a connection open for days.
   *
   * - Repeat: asking again changes nothing. After the yes, the action is done once, whoever asks and how often.
   * - An action that the active release does not name for the agent any more is closed, as in `call`. The approval stays as it is: when the
   *   action comes back before the time of the case is over, the yes counts.
   */
  async approval(agent: OutsideAgent, approvalId: string, signal?: AbortSignal): Promise<DoorAnswer> {
    const notKnown: DoorAnswer = { state: 'refused', code: 'not_valid', message: 'There is no such approval for you.' }
    const waiting = await this.parts.waiting(agent.areaId, approvalId)
    if (!waiting || waiting.scope.areaId !== agent.areaId) return notKnown
    // an approval of another agent, or of a run that the Runtime runs itself, is not there for this one
    const run = await this.parts.runs.find(agent, waiting.scope.runId)
    if (!run) return notKnown
    // the release of the run has the action, because it was asked for: only the active one can have closed it since
    const active = await this.parts.release(agent)
    if (!active) return noDoor()
    if (!toolsIn(agent, active).some(({ ref }) => ref.kind === 'action' && ref.id === waiting.actionId)) return notNamed(waiting.actionId)
    // not for a run that is over: its approvals were taken back, perhaps a moment ago, and the gateway says so
    if (waiting.state === 'open' && !run.isOver) return { state: 'waits_for_approval', approvalId, message: 'Nobody has decided yet. Ask again later.' }
    // given: do it now. Refused, over, withdrawn or used: the gateway says what became of the request, and never does it twice
    const result = await this.parts.gateway.act(
      { scope: waiting.scope, requestKey: waiting.requestKey, tool: { kind: 'action', id: waiting.actionId }, input: waiting.input, agentId: agent.agentId, accessKey: agent.keyId, forPerson: null, observationIds: [...waiting.observationIds], approvalId },
      signal,
    )
    // without an action worker nothing happened yet, and the yes of the person holds for the next question
    // and so it does for a message that may go out in the morning only
    const isForMorning = result.kind === 'refused' && result.until !== undefined
    if (run.isOfOneCall && result.kind !== 'waiting' && result.kind !== 'needs_access' && result.kind !== 'needs_worker' && !isForMorning) await this.parts.runs.close(run.scope)
    return answerOf(result)
  }

  /** The agent says that its case is done. Later calls with the same case id begin a new run of the same case. */
  async closeCase(agent: OutsideAgent, caseId: string): Promise<DoorAnswer> {
    if (!(await this.parts.release(agent))) return noDoor()
    if (!isCaseId(caseId)) return { state: 'refused', code: 'bad_input', message: `The id of a case is one line of at most ${MOST_CASE_ID} characters.` }
    const wasOpen = await this.parts.runs.closeCase(agent, spelled(caseId))
    return wasOpen ? { state: 'done', output: null, receipt: caseId } : { state: 'refused', code: 'not_valid', message: 'Nothing is open for this case.' }
  }
}

/**
 * Names a request within its run by what is asked: the same tool with the same input is the same request, so a kit that sends a call
 * again after its own timeout does not ask for a second thing. Fields in another order are the same input.
 */
export function requestKeysOf(tool: ToolRef, input: JsonObject, keyed: DoorParts['keyed']): [string, ...string[]] {
  const nameOf = (digest: string) => `door/${tool.kind}/${tool.id}/${digest.slice(0, 32)}`
  const [newest, ...earlier] = keyed(inputDigest(input))
  return [nameOf(newest), ...earlier.map(nameOf)]
}

/** The tools of the release of a case (`own`). What the active release does not name for the agent any more stays closed, also in a case that began before. */
function toolsOf(agent: OutsideAgent, { active, own }: { active: DoorRelease; own: DoorRelease }): DoorTool[] {
  if (own === active) return toolsIn(agent, own)
  const tools = toolsIn(agent, own, active)
  const still = new Set(toolsIn(agent, active).map(({ ref }) => `${ref.kind}:${ref.id}`))
  return tools.filter(({ ref }) => still.has(`${ref.kind}:${ref.id}`))
}

/** The reads and actions that the file of the agent names. An agent that only reads gets no action. */
function namedFor(pkg: AgentPackage, agentId: string): Array<{ ref: ToolRef; entry: Read | Action }> {
  const file = Object.hasOwn(pkg.agents, agentId) ? pkg.agents[agentId] : undefined
  if (!file) return []
  const named: ReturnType<typeof namedFor> = []
  for (const tool of file.tools) {
    const [kind, id] = [tool.slice(0, tool.indexOf(':')), tool.slice(tool.indexOf(':') + 1)]
    // a rule is decided inside the Runtime and reaches no business system: it is no tool of the door
    if (kind !== 'read' && kind !== 'action') continue
    if (kind === 'action' && file.mode !== 'act') continue
    const entries: Record<string, Read | Action> = kind === 'read' ? pkg.reads : pkg.actions
    const entry = Object.hasOwn(entries, id) ? entries[id] : undefined
    if (entry) named.push({ ref: { kind, id }, entry })
  }
  return named
}

/**
 * The tools that an agent of the Runtime can use for a person, and that this agent never gets through the door: nobody stands behind its
 * calls, so the gateway would refuse each one.
 */
export const toolsForPerson = (pkg: AgentPackage, agentId: string): Array<{ kind: ToolRef['kind']; id: string; title: string }> =>
  namedFor(pkg, agentId).filter(({ ref }) => toolNeedsPerson(pkg, ref)).map(({ ref, entry }) => ({ ...ref, title: entry.title }))

/** `active`: when a tool of `pkg` has no more days, the release that is active now can have given it some. */
function toolsIn(agent: OutsideAgent, { pkg, today }: DoorRelease, active?: DoorRelease): DoorTool[] {
  const holds = (ref: ToolRef, entry: Read | Action) => whyNotInUse(entry, today) === null || (active !== undefined && holdsByActive(pkg, active.pkg, `${ref.kind}/${ref.id}`, today))
  const named = namedFor(pkg, agent.agentId).filter(({ ref, entry }) => holds(ref, entry))
  // the same names as for an agent of the Runtime: the vendors of models take them
  const names = toolNames(named.map(({ ref }) => `${ref.kind}:${ref.id}`))
  // a tool that is left out keeps its name, so no other one is called by it
  return named.filter(({ ref }) => !toolNeedsPerson(pkg, ref)).map(({ ref, entry }) => ({
    name: names.get(`${ref.kind}:${ref.id}`)!,
    ref,
    title: entry.title,
    description: entry.description ?? entry.title,
    // plain JSON Schema: a vendor refuses every request of an agent that has a tool with words of the package format, such as `minimum: "0.01"`
    input: jsonSchemaOf(ref.kind === 'action' ? withoutPerson(entry.input) : entry.input),
    needsCase: ref.kind === 'action' && (entry as Action).key.some(namesTheRun),
  }))
}

/**
 * True for a part of a key that names the run or its case: `${run.caseId}`, `${run.id}`, `${run.startedAt}`. The person for whom it works is
 * the same in every run of theirs, so they are no such part. Each reference is read with
 * the parser of the package, as the gateway reads it, so `${input.run}` is none. A part that cannot be read is left to the gateway.
 */
function namesTheRun(part: string): boolean {
  for (const [reference] of part.matchAll(/\$\{[^}]*\}/g)) {
    const parsed = parseExpression(reference)
    if (parsed.ok && parsed.expr.kind === 'reference' && parsed.expr.reference.root === 'run' && !isOfRunPerson(parsed.expr.reference.field)) return true
  }
  return false
}

const isWithOther = (result: ActionResult): boolean => result.kind === 'needs_worker' && result.isAtWork === true

/** `others`: how else a system can have what was looked for, when it was not found. */
function answerOf(result: ActionResult, others: string | null = null): DoorAnswer {
  const noted = (notes: readonly string[] = []) => (notes.length > 0 || others !== null ? { notes: [...notes, ...(others === null ? [] : [others])] } : {})
  switch (result.kind) {
    case 'done':
      return { state: 'done', output: result.output, receipt: result.receipt, ...noted(result.notes) }
    case 'refused':
      // the gateway could not look into its ledger, or may not send now: it says nothing about an earlier call for the same
      if (result.code === 'unavailable') return { state: 'not_known_yet', code: result.code, message: `${result.message} ${MAY_HAVE_HAPPENED}` }
      return { state: 'refused', code: result.code, message: result.message, ...noted() }
    case 'waiting':
      return { state: 'waits_for_approval', approvalId: result.approvalId, message: 'A person has to say yes first. Nothing has happened yet. Ask later how it stands, with this approvalId.' }
    case 'needs_access':
      if (result.isAsked) return { state: 'needs_access', message: 'The business system asks something before it does this, and a person was asked to answer. This call has done nothing yet. Ask again later with the same input.' }
      return { state: 'needs_access', message: 'A person has to connect their account first. They were asked. This call has done nothing yet. Ask again later with the same input.' }
    case 'failed':
      return { state: 'failed', code: result.code, message: result.message, ...noted() }
    case 'needs_worker':
      if (result.isAtWork) return { state: 'not_known_yet', code: AT_WORK, message: 'An agent of another platform has taken this, and is not done yet. Only the same call again says how it stands: it is done at most once.' }
      return { state: 'failed', code: 'no_worker', message: 'The program of the customer that does this is not there now. This call did nothing. Ask again later with the same input.' }
    case 'unknown':
      return { state: 'unknown', message: 'Nobody can say yet whether this happened. A person looks at it. Do not ask for it in another way. Ask for the same again later to hear how it ended: nothing is sent a second time.' }
  }
}
