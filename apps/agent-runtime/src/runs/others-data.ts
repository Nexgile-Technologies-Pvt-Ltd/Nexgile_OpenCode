/**
 * What a run has read with the own access of a person (docs/agents/person-access.md). The business system showed it to them, and may not show
 * it to an operator here. So it is for this person, and for auditors, because the record has to say on what a decision rests. It covers the
 * answer itself, the words with which the system has refused, and what rests on them: the output of a step, why it has failed, the values of a
 * rule, what another read or a helper was asked with, the words with which that one was refused, because they can repeat it, and the output of
 * the run. When nobody knows what became of an action, the read that looks for it can use the own access of a person too: then the same holds
 * for what the system said to it.
 *
 * What an action was called with stays to be seen: whoever approves it, or finds out what became of it, has to know that. So does the text of a
 * question: it was written for whoever is asked.
 *
 * What somebody says to an agent in a conversation is for them alone, not even for an auditor (docs/agents/conversations.md). So of its runs
 * nobody else reads what was asked, read, thought and answered. What an action was called with stays to be seen there too.
 */
import { neverEvent, type RunEvent, type SeenThrough } from '@nexgile/agent-runtime/contracts'
import { changedData, mayQuoteSystem } from '@nexgile/agent-runtime/gateway'
import { type AreaTx, askedAfter, failedRequests, type FailedRequest, findConversationOfRun, getRunFacts, madeFor, readForOthers, readRequests, restingOn, rulesWithout, startOfRun, talkersOfRuns } from '@nexgile/agent-runtime/store'
import { checkTemplate, type ExprReference } from '@nexgile/agent-spec/expr'
import { walkSteps, type AgentPackage } from '@nexgile/agent-spec/schema'
import { type Caller, isProgramKey } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import { maySeeValues, readerOf } from './may-see.ts'
import { packageOf } from './packages.ts'

export interface Reader {
  /** Null: an access key. */
  person: string | null
  isAuditor: boolean
}

export interface OthersData {
  /** There is something that the reader may not see. */
  isThere: boolean
  /** The run belongs to the conversation of somebody else. */
  isTalk: boolean
  /** The receipts of what this run has read, and of what the runs have read that belong together with it. */
  receipts: ReadonlySet<string>
  /** `number`: the place of the event in the run. */
  isIn(event: RunEvent, number: number): boolean
}
const NOTHING: OthersData = { isThere: false, isTalk: false, receipts: new Set(), isIn: () => false }

/** What the first look at a run finds, for nearly every run nothing. */
export interface FirstLook {
  read: Awaited<ReturnType<typeof readForOthers>> extends Map<string, infer Reads> ? Reads : never
  failed: FailedRequest[]
  /** The person to whose conversation it belongs. */
  talker: string | null
}

/** The first look at many runs at once, for a page that shows something of each: one after the other, each would take transactions of its own. */
export async function firstLooks(tx: AreaTx, runIds: readonly string[], reader: Reader): Promise<(runId: string) => FirstLook> {
  const isAll = reader.isAuditor
  const [read, failed, talkers] = [isAll ? null : await readForOthers(tx, runIds, reader.person), isAll ? null : await failedRequests(tx, runIds), await talkersOfRuns(tx, runIds)]
  return (runId) => ({ read: read?.get(runId) ?? [], failed: failed?.get(runId) ?? [], talker: talkers.get(runId) ?? null })
}

/** What this reader may not see of the run. */
export async function othersDataOf(runtime: Runtime, area: string, runId: string, reader: Reader, look?: FirstLook): Promise<OthersData> {
  const first = look ?? (await runtime.store.inArea(area, (tx) => firstLooks(tx, [runId], reader), 'runs.others_data'))(runId)
  const [others, isTalk] = [await othersReadsOf(runtime, area, runId, reader, first), first.talker !== null && first.talker !== reader.person]
  if (!isTalk) return others
  const reads = await runtime.store.inArea(area, (tx) => readRequests(tx, runId), 'runs.talk')
  return { ...others, isThere: true, isTalk, isIn: (event, number) => isOfTalk(event, reads) || others.isIn(event, number) }
}

export const WORDS = ['shown', 'hidden', 'others_data'] as const
/** Whether a caller may read what stands in this run. `hidden`: their role does not show the values of a case. `others_data`: something of it was read with the access of somebody else, or said in their conversation. */
export async function wordsFor(runtime: Runtime, area: string, runId: string, caller: Caller): Promise<(typeof WORDS)[number]> {
  if (!maySeeValues(caller, area)) return 'hidden'
  return (await othersDataOf(runtime, area, runId, readerOf(caller, area))).isThere ? 'others_data' : 'shown'
}

/** The same for many runs, with one look at all of them. */
export async function wordsForAll(runtime: Runtime, area: string, runIds: readonly string[], caller: Caller): Promise<Map<string, (typeof WORDS)[number]>> {
  const ids = [...new Set(runIds)]
  if (ids.length === 0 || !maySeeValues(caller, area)) return new Map(ids.map((id) => [id, 'hidden']))
  const reader = readerOf(caller, area)
  const lookAt = await runtime.store.inArea(area, (tx) => firstLooks(tx, ids, reader), 'runs.others_data')
  return new Map(await Promise.all(ids.map(async (id) => [id, (await othersDataOf(runtime, area, id, reader, lookAt(id))).isThere ? 'others_data' : 'shown'] as const)))
}

/** The conversation to whose message the run answers, or in which it was started, and whose it is. Null: it belongs to none. */
export async function talkOf({ store }: Pick<Runtime, 'store'>, area: string, runId: string): Promise<{ id: string; personId: string } | null> {
  return store.inArea(area, (tx) => findConversationOfRun(tx, runId), 'runs.talk')
}

export async function isTalkOfOther(runtime: Pick<Runtime, 'store'>, area: string, runId: string, person: string | null): Promise<boolean> {
  const talk = await talkOf(runtime, area, runId)
  return talk !== null && talk.personId !== person
}

type Checked = Extract<RunEvent, { type: 'content.checked' }>
/** What a server of the company or a rule in words has said stands there: a reason, and the sentence. */
const quotes = (event: Checked): boolean => (event.checks?.length ?? 0) > 0
/** What the run was started with was looked at. */
const isOfInput = ({ step, requestKey, place }: Checked): boolean => step === null && requestKey === null && place === 'input'

/** `reads`: the keys of what was looked for. */
function isOfTalk(event: RunEvent, reads: ReadonlySet<string>): boolean {
  switch (event.type) {
    // what was looked for says what they wanted to know, and the answer too
    case 'action.asked':
    case 'action.done':
    case 'action.refused':
    case 'action.failed':
    case 'action.unknown':
    // whom it did not reach
    case 'action.came_back':
    case 'database.asked':
    case 'other_agent.told':
    case 'other_agent.answered':
      return reads.has(event.requestKey)
    // whoever is asked reads the question in the inbox
    case 'question.asked':
    case 'question.answered':
    // the texts of an approval and of a question in the language of somebody who reads them
    case 'text.translated':
    // who outside was asked can stand in what was said, and the words of the email and of the page are written from it
    case 'outside.asked':
    case 'outside.sent':
    case 'outside.answered':
    case 'file.given':
    case 'file.came':
    case 'file.unlocked':
    case 'file.sent':
    case 'file.fetched':
    case 'file.placed':
    case 'file.taken_away':
    case 'file.deleted':
    case 'results.left':
    case 'file.corrected':
    case 'file.piece_corrected':
    case 'helper.asked':
    case 'code.asked':
    case 'code.ended':
    case 'file.made':
    case 'file.written':
    case 'file.not_written':
    case 'step.finished':
    case 'rule.decided':
    case 'answer.scored':
    case 'sentences.checked':
    // its topics are what they talked about
    case 'fit.checked':
    case 'memory.used':
    case 'memory.proposed':
    case 'kept.found':
    case 'knowledge.kept':
    case 'run.repeated':
    case 'run.settled':
    case 'case.came_again':
    case 'sources.compared':
    case 'run.started':
    case 'run.finished':
    // what a model thinks before it answers is about what was said
    case 'model.thought':
    // with made-up data in the place of people, and still what they talked about
    case 'case.given_out':
    // a plan is made of what the run is about, and so is what a person says to it
    case 'plan.made':
    case 'job.asked':
    case 'plan.told':
    case 'plan.ended':
    // what an agent fills in at a site, and what stands there, is about what was said
    case 'computer.acted':
    // the same for the files and the commands on its workbench
    case 'workbench.did':
      return true
    // what was found is said in kinds and numbers, and a rule in words quotes the sentence
    case 'content.checked':
      return quotes(event)
    // how many words, and none of them
    case 'file.read':
    case 'file.rows':
    case 'file.shown':
    // how many rows each system gave, and none of them
    case 'database.put_together':
    // how long a list was, and how it was written
    case 'lists.sent':
    case 'lists.read':
    // only that something stands beside the chat, and which kind
    case 'sheet.made':
    case 'step.started':
    case 'step.retried':
    case 'steps.taken':
    case 'code.kept':
    case 'answers.pinned':
    case 'model.called':
    case 'model.level':
    case 'action.looked_for':
    case 'action.put_off':
    case 'action.let_out':
    case 'approval.asked':
    case 'approval.said':
    case 'approval.taken_back':
    case 'approval.decided':
    case 'outside.opened':
    case 'outside.ended':
    case 'conversation.heard':
    case 'run.stopped':
    case 'run.continued':
    case 'run.tried_again':
    // who has read what came, and nothing of it
    case 'case.looked_at':
    case 'case.kept_back':
    case 'case.classed':
    case 'case.class_asked':
    case 'case.class_decided':
    case 'job.stopped':
    // how much was found on a page, and none of it
    case 'file.page_read':
    case 'file.reading_asked':
    // with which key, and nothing of what was in it
    case 'protect.used':
    case 'computer.opened':
    case 'computer.taken':
    case 'computer.given_back':
    case 'computer.ended':
    case 'workbench.opened':
    case 'workbench.loaded':
    case 'workbench.taken':
    case 'workbench.given_back':
    case 'workbench.ended':
    case 'workbench.folder_deleted':
      return false
    // whoever adds a kind of event decides here whether it says something of what was said
    default:
      return neverEvent(event)
  }
}

/** The same without the rule for conversations: for whoever decides about an action, and has to see on what it rests. */
export async function othersReadsOf(runtime: Runtime, area: string, runId: string, reader: Reader, look?: FirstLook): Promise<OthersData> {
  if (reader.isAuditor) return NOTHING
  const { store } = runtime
  const all = look ?? (await store.inArea(area, (tx) => firstLooks(tx, [runId], reader), 'runs.others_data'))(runId)
  const failedForOther = all.failed.filter(({ forPerson }) => forPerson !== null && forPerson !== reader.person)
  if (all.read.length + failedForOther.length === 0) return NOTHING
  const facts = await store.inArea(area, (tx) => getRunFacts(tx, runId), 'runs.others_data')
  const pack = facts && (await packageOf(runtime, area, facts.release.digest))
  const isOwn = ({ tool }: { tool: SeenThrough }) => accessOf(pack, tool.id) !== 'itself'
  const [own, failed] = [all.read.filter(isOwn), failedForOther.filter(({ tool }) => tool.kind === 'read').filter(isOwn)]
  // nobody has heard these words, neither a step nor an agent, so nothing rests on them
  const looked = new Set(failedForOther.flatMap(({ runId: id, requestKey, tool }) => (id === runId && tool.kind === 'action' && looksAs(pack, tool.id) !== 'itself' ? [requestKey] : [])))
  const isLook = (event: RunEvent): boolean => event.type === 'action.unknown' && looked.has(event.requestKey) && mayQuoteSystem(event.problem)
  if (own.length + failed.length === 0) return { ...NOTHING, isIn: isLook }

  const receipts = new Set(own.map(({ id }) => id))
  // a workflow gives its values to the ones that it starts and takes theirs. Runs from before #1463 do not say which of them rest on what the
  // other run has read, so everything counts
  const isShared = [...own, ...failed].some((one) => one.runId !== runId)
  const here = failed.filter((one) => one.runId === runId)
  const [free, { first, questions, requests }] = isShared
    ? [new Set<string>(), { first: null, questions: new Set<number>(), requests: new Set<string>() }]
    // a rule whose step is not over yet does not say on what it rests either
    : await store.inArea(area, async (tx) => [await rulesWithout(tx, runId, [...receipts]), await askedAfter(tx, runId, [...receipts])] as const, 'runs.others_data')
  // an agent hears the words with which the system of this person has refused, and no step says that it rests on them
  const heard = here.find(({ isOfAgent }) => isOfAgent)?.number ?? Infinity
  const isAll = (number: number) => isShared || number > heard
  // a step that has failed says why in the words of what it has met, and does not say on what they rest
  const begun = Math.min(first ?? Infinity, here[0]?.number ?? Infinity)
  const refused = new Set(here.map(({ requestKey }) => requestKey))
  // whoever refuses a read can say again what it was asked with
  for (const one of all.failed) if (one.runId === runId && one.tool.kind === 'read' && (isAll(one.asked) || questions.has(one.asked))) refused.add(one.requestKey)
  return {
    isThere: true,
    isTalk: false,
    receipts,
    isIn(event, number) {
      switch (event.type) {
        case 'action.asked':
          return event.tool.kind === 'read' && (isAll(number) || questions.has(number))
        case 'helper.asked':
          return isAll(number) || questions.has(number)
        case 'action.done':
          return receipts.has(event.receipt)
        // the query can repeat what was read before
        case 'database.asked':
          return event.person !== reader.person
        case 'action.refused':
        case 'action.failed':
        case 'action.unknown':
          return refused.has(event.requestKey) || isLook(event) || (changedData(event.problem)?.some((receipt) => receipts.has(receipt)) ?? true)
        case 'step.finished':
          return isAll(number) || event.observationIds.some((id) => receipts.has(id)) || (event.problem !== null && number > begun)
        case 'rule.decided':
        case 'answer.scored':
        // it quotes the sources of an answer
        case 'sentences.checked':
        // what an agent wanted to keep can hold what it has read
        case 'memory.used':
        case 'memory.proposed':
        // and so can its thoughts
        case 'model.thought':
        // and so can a program with its files, what it says about them, and what it writes
        case 'code.asked':
        case 'code.ended':
        case 'file.made':
        case 'file.written':
        case 'file.not_written':
        // and what a step has put into a knowledge base has a title and a key
        case 'knowledge.kept':
        // what an agent has read goes into the forms of a site, and stands on its pages then
        case 'computer.acted':
        // and into the files of its workbench
        case 'workbench.did':
          return isAll(number) || (number > begun && !free.has(event.step))
        // a plan is written after its agent has seen what the workers have read, and does not say on what it rests
        case 'plan.made':
        case 'job.asked':
        case 'plan.told':
        case 'plan.ended':
          return isAll(number) || number > begun
        // the documents that the person may read, and what they say
        case 'sources.compared':
        case 'run.finished':
        // a test holds what the systems answered
        case 'case.given_out':
          return true
        // the sentence can be one of the answer, which is looked at before the event that brings it
        case 'content.checked':
          return quotes(event) && (isOfInput(event) ? isShared : isAll(number) || (event.requestKey !== null && (requests.has(event.requestKey) || refused.has(event.requestKey))) || (number > begun && !(event.step !== null && free.has(event.step))))
        case 'run.started':
        case 'case.came_again':
        case 'file.given':
        case 'file.came':
        case 'file.unlocked':
        case 'file.sent':
        case 'file.fetched':
        case 'file.placed':
        case 'file.taken_away':
        case 'file.deleted':
        case 'results.left':
        case 'file.corrected':
        case 'file.piece_corrected':
          return isShared
        default:
          return false
      }
    },
  }
}

/** Whether a caller may see the values of one event of a run. `number`: its place in the run. */
export async function maySeeValuesOf(runtime: Runtime, area: string, runId: string, { event, number }: { event: RunEvent; number: number }, caller: Caller, look?: FirstLook): Promise<boolean> {
  const reader = readerOf(caller, area)
  if (isProgramKey(caller) && (!isOfProgram(event) || (await runtime.store.inArea(area, (tx) => startOfRun(tx, runId), 'runs.of_key'))?.accessKey !== caller.id)) return false
  if (maySeeValues(caller, area) || isProgramKey(caller)) return !(await othersDataOf(runtime, area, runId, reader, look)).isIn(event, number)
  return (await ownDataOf(runtime, area, runId, reader.person))?.isIn(event, number) ?? false
}

/**
 * What a key that was made for one example (TLK-3) reads of a run that it has begun, as a caller over A2A does: what the run was started with, the files
 * that came out of it, and its result. What the run has read, thought and asked in between is not for it, and of a failure it reads the code alone.
 */
export const isOfProgram = (event: RunEvent): boolean =>
  event.type === 'run.started' || (event.type === 'run.finished' && event.problem === null) || event.type === 'file.given' || event.type === 'file.made' || event.type === 'file.written'

export interface OwnData {
  /** `number`: the place of the event in the run. */
  isIn(event: RunEvent, number: number): boolean
}

/**
 * What somebody without a role for the values may see all the same, because the run works in their name (#1561): what they have started it with
 * and answered in it, what was read with their own access, whatever rests on nothing else, a program with what came out of it as well, and the sentence with which the run ends, when it
 * holds no value that rests on something else. Null: the run is not for them.
 *
 * What a system answered to an account of the application, and what another person said, is not theirs. A step names the reads on which it
 * rests, and none of the other answers, so after the first of those only their own reads and that sentence are certain. A run that another run
 * has started does not say where its input comes from: there it is the same from its beginning on. Why a step or the run has failed is said in
 * the words of what it has met, which can be such an answer: they read that it has failed, and with which code.
 */
export async function ownDataOf(runtime: Runtime, area: string, runId: string, person: string | null): Promise<OwnData | null> {
  if (person === null) return null
  const { store } = runtime
  const run = await store.inArea(area, (tx) => madeFor(tx, runId, person), 'runs.own_data')
  if (!run) return null
  const pack = await packageOf(runtime, area, run.releaseDigest)
  const reads = run.reads.map(({ receipt }) => receipt)
  const own = run.reads.flatMap(({ receipt, read, isForThem }) => (isForThem && accessOf(pack, read) === 'person' ? [receipt] : []))
  const receipts = new Set(own)
  const sentences = pack ? openSentences(pack, run) : new Set<string>()
  // what an agent has heard of a system that refused it stands in no list of reads
  const { steps, before, foreign, requests, heard } = await store.inArea(area, async (tx) => {
    const failed = (await failedRequests(tx, [runId])).get(runId) ?? []
    const first = failed.find((one) => one.runId === runId && one.isOfAgent && !(one.tool.kind === 'read' && one.forPerson === person && accessOf(pack, one.tool.id) === 'person'))?.number
    return { ...(await restingOn(tx, runId, { own, reads, person, until: first })), heard: first }
  }, 'runs.own_data')
  const isBefore = (number: number) => !run.isInner && number < Math.min(before ?? Infinity, heard ?? Infinity)
  return {
    isIn(event, number) {
      if (event.type === 'run.started' || event.type === 'file.given' || event.type === 'file.came' || event.type === 'file.sent' || event.type === 'file.fetched' || event.type === 'file.placed' || event.type === 'file.taken_away' || event.type === 'file.deleted' || event.type === 'results.left' || event.type === 'file.corrected' || event.type === 'file.piece_corrected') return !run.isInner
      // what somebody else, or an event, brought later for the case is not theirs
      if (event.type === 'case.came_again') return !run.isInner && event.startedBy.kind === 'person' && event.startedBy.id === person
      if (event.type === 'action.done') return receipts.has(event.receipt)
      // an answer is looked at before the event that says whose it is
      if (event.type === 'content.checked') {
        if (isOfInput(event)) return !run.isInner
        if (event.place === 'from_outside' && event.requestKey !== null) return requests.has(event.requestKey)
        return isBefore(number) && (event.step === null ? number < (foreign ?? Infinity) : steps.has(event.step))
      }
      // the query can repeat what was read before with an account of the application
      if (event.type === 'database.asked') return event.person === person && isBefore(number)
      if (event.type === 'question.answered' || event.type === 'plan.told') return event.person === person
      if (event.type === 'step.finished') return event.problem === null && ((isBefore(number) && steps.has(event.step)) || sentences.has(event.step.split('/')[0]!))
      if (event.type === 'rule.decided' || event.type === 'answer.scored' || event.type === 'sentences.checked' || event.type === 'sources.compared' || event.type === 'file.written' || event.type === 'file.not_written' || event.type === 'knowledge.kept') return isBefore(number) && steps.has(event.step)
      // a program names nothing on which it rests: it is theirs as long as nothing else has come into the run
      // and a plan neither
      if (event.type === 'plan.made' || event.type === 'job.asked' || event.type === 'plan.ended' || event.type === 'code.asked' || event.type === 'code.ended' || event.type === 'code.kept' || event.type === 'file.made' || event.type === 'computer.acted') return isBefore(number) && number < (foreign ?? Infinity)
      // the end of a run does not name the reads on which it rests
      return event.type === 'run.finished' && event.problem === null && isBefore(number) && own.length === reads.length
    },
  }
}

/** The steps that end the run with a sentence that the package has written whole, or in which there is nothing but what the person has given the run. */
function openSentences(pack: AgentPackage, { workflow: id, isInner }: { workflow: string; isInner: boolean }): ReadonlySet<string> {
  const open = new Set<string>()
  const isOpen = ({ reference: { root } }: ExprReference) => root === 'run' || root === 'index' || (root === 'input' && !isInner)
  if (Object.hasOwn(pack.workflows, id)) walkSteps(pack.workflows[id]!, (step) => {
    if (step.kind === 'end' && checkTemplate(step.message ?? '', {}).references.every(isOpen)) open.add(step.id)
  })
  return open
}

/** With whose account the Runtime looks whether an action happened. As `accessOf`. */
export function looksAs(pack: AgentPackage | null, action: string): 'person' | 'itself' | null {
  return pack && Object.hasOwn(pack.actions, action) ? accessOf(pack, pack.actions[action]!.check.read) : null
}

/** The read answers questions about tables. */
export const asksTables = (pack: AgentPackage | null, read: string): boolean => pack !== null && Object.hasOwn(pack.reads, read) && 'question' in pack.reads[read]!.call

/** The read says which things of the map the documents name that it finds (docs/agents/knowledge-facts.md). */
const namesRecords = (pack: AgentPackage | null, read: string): boolean => {
  const call = pack !== null && Object.hasOwn(pack.reads, read) ? pack.reads[read]!.call : null
  return call !== null && 'search' in call && 'things' in call && call.things !== undefined
}

/**
 * With whose account a read asks its system. An agent that works for a person can also read with an account of the application. A question about
 * tables always counts as theirs: the login is one of the application, and the map gives it the rows of this person and no others (docs/agents/questions.md).
 * So does a search that says which customers and orders its documents name.
 * Null: without the package nobody can say it.
 */
export function accessOf(pack: AgentPackage | null, read: string): 'person' | 'itself' | null {
  if (asksTables(pack, read) || namesRecords(pack, read)) return 'person'
  const name = pack && Object.hasOwn(pack.reads, read) ? pack.reads[read]!.connection : null
  const connections = pack?.connections?.connections ?? {}
  return name !== null && Object.hasOwn(connections, name) ? connections[name]!.access : null
}
