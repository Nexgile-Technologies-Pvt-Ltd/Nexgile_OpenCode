/**
 * The four ways in which people use the agent, each as the steps that a person goes through (MSR-2). A step can be done
 * again: what is there already stays, and what an earlier try left in the middle is finished first.
 */
import type { AgentChatMessage, MeetingPoints, RecoveryArea, RecoveryRun } from '@nexgile/platform-client'
import { casesSoFar, questionsIn } from '../../../apps/web/src/specs/knowledge/meeting/needs.ts'
import { TAKE_AT_ONCE } from '../../../apps/web/src/specs/knowledge/meeting/store.ts'
import { ideasOf } from '../../../apps/web/src/specs/recovery/product-tree.ts'
import { areaErrorKey, chosenFirst, createDocuments, documentKey, isOver, PAUSE_KEYS, REPOSITORY_ERROR_KEYS } from '../../../apps/web/src/specs/recovery/model.ts'
import { GET_STARTED_SOURCE } from '../../../packages/spec-model/src/skills/rubric-checks.ts'
import { all } from '../all-pages.ts'
import { requirementsOf } from '../read-page.ts'
import type { RunPart } from '../shape.ts'
import { answerCard, NO_ANSWER } from './answers.ts'
import { answerQuestions, ask, endedAs, goOnBody, lastAnswer, newChat, orGiveUp, TRIES } from './ask.ts'
import { untilPagesLookedAt } from './looks.ts'
import type { RunRequest, STEPS } from './state.ts'
import { acceptAll, changeEverywhere, note, takeProposals } from './take.ts'
import { Failed, goOn, maybeOfProvider, modelProblem, refusalOf, RUN_BUDGET, Stopped, wordsOf, type World } from './world.ts'

/** The meeting that the product `new` is written without, and that `change` brings. */
export const MEETING = 'meeting-10-december.vtt'
const LOOK_MS = 5_000
/** An area can take ten minutes: whoever looks at the terminal hears of it in between. */
const TELL_MS = 2 * 60_000
/** A run without any change for so long never ends. */
const STILL_MS = 40 * 60_000

/** The words of the web app's buttons, and what a person types. */
export const WORDS = {
  start: 'Get started',
  goOn: 'continue Get started',
  page: 'Write the page for matching an invoice with its purchase order. Go into full depth: every rule, every case, what happens when something is wrong, and who may do what.',
  written: 'Please write it as a page of the project now, not only here in the chat.',
} as const

export interface StepsOf {
  w: World
  /** Loads the product of the part into its project, which is made when it is not there. */
  load(options: { without: readonly string[] }): Promise<void>
  /** What the run may still cost */
  budgetLeft(): number
}

const projectOf = (w: World): string => {
  if (!w.part.project) throw new Failed('It has no project yet: go on from its first step')
  return w.part.project.id
}

// ---- new ----

/** The steps of Get started that come once the requirements were written. */
const REQUIREMENTS_ARE_THERE: ReadonlySet<string> = new Set(['design', 'work_items', 'done'])
/** Cards and sentences of one conversation; Get started needs about six. */
const TURNS_MAX = 24

/** The answer of Get started that leads to the page of a long run (get-started.md, step 3). */
const IN_ONE_GO = /\bin one go\b/i

const answersCard = (answer: AgentChatMessage): boolean => answer.status === 'done' && ((answer.questions?.length ?? 0) > 0 || answer.taken !== undefined)

async function takeOver(w: World, chatId: string, answer: AgentChatMessage): Promise<number> {
  const taken = await takeProposals(w, chatId, answer)
  await untilPagesLookedAt(w, projectOf(w))
  return taken + (await acceptAll(w, projectOf(w)))
}

async function getStarted(s: StepsOf): Promise<void> {
  const { w } = s
  const projectId = projectOf(w)
  const params = { orgId: w.orgId, projectId }
  const step = async (): Promise<string | null> => (await w.api.call('specs.workflows.get', { params: { ...params, workflow: 'get_started' } })).run?.step ?? null
  // in full depth they stand in the pages of the features (DPH-7), otherwise in specs of their own
  const hasRequirements = async (): Promise<boolean> => {
    if ((await w.api.call('specs.contents.get', { params })).specs.some((s) => s.documents.some((d) => d.kind === 'requirements'))) return true
    for (const { id } of (await w.api.call('specs.features.tree', { params })).items) {
      const page = await w.api.call('specs.document.get', { params: { orgId: w.orgId, documentId: id } })
      if (requirementsOf(page).length > 0) return true
    }
    return false
  }
  const skill = (await w.api.call('specs.skills.list', { params })).items.find((s) => s.source === GET_STARTED_SOURCE)
  if (!skill) throw new Failed('The project has no skill "Get started"')

  // a run that was killed left an answer whose cards nobody pressed yet
  let answer = w.part.chatId ? await lastAnswer(w, w.part.chatId, WORDS.start) : null
  let failures = 0
  let still = 0
  for (let turn = 0; ; turn++) {
    if (answer) {
      const before = await step()
      const taken = await takeOver(w, w.part.chatId!, answer)
      if (REQUIREMENTS_ARE_THERE.has(before ?? '') && (await hasRequirements())) return
      failures = taken === 0 && ['failed', 'stopped'].includes(endedAs(answer)) ? failures + 1 : 0
      orGiveUp(w, answer, failures)
      still = taken > 0 || answersCard(answer) ? 0 : still + 1
      if (still >= TRIES || turn >= TURNS_MAX) throw new Failed(`No requirements were written: Get started stands at the step "${before ?? 'not begun'}" after ${w.part.requests.length} answers`)
      if (answersCard(answer)) {
        const card = answerCard(answer.questions!)
        if (card.said.some((one) => IN_ONE_GO.test(one.answer))) w.part.inOneGo = true
        answer = await answerQuestions(w, w.part.chatId!, answer, card)
        continue
      }
      // the agent names the page, and the person goes on there
      if (w.part.inOneGo && endedAs(answer) !== 'failed' && endedAs(answer) !== 'stopped') return await inOneGo(s)
      const more = goOnBody(answer)
      if (more) {
        answer = await ask(w, w.part.chatId!, more, more.text!)
        continue
      }
    }
    const isBegun = (await step()) !== null
    w.part.chatId = await newChat(w, projectId)
    w.save()
    const text = isBegun ? WORDS.goOn : WORDS.start
    answer = await ask(w, w.part.chatId, { text, skillId: skill.id }, text)
  }
}

/**
 * WHL-7: one tree of all features, approved once, and helpers write the pages. Whoever plays the person knows no more than the documents say, so the
 * questions of the tree get the recommended answer, which the tree is made with, and what no document asks for is left out.
 */
async function inOneGo(s: StepsOf): Promise<void> {
  const { w } = s
  // a run that was killed left one that is approved, or over by now
  if (w.part.recoveryId === null || !['planned', 'running', 'done'].includes((await runOf(w)).state)) await plan(s)
  const params = { orgId: w.orgId, projectId: projectOf(w), runId: w.part.recoveryId! }
  if ((await runOf(w)).state === 'planned') {
    const tree = await w.api.call('specs.recovery.tree.get', { params })
    const asked = [
      ...(tree.questions ?? []).map((q) => ({ id: `tree:${q.id}`, text: `${q.text} (told: ${q.options[q.recommended]?.label ?? NO_ANSWER})` })),
      ...(tree.needs ?? []).map((text, i) => ({ id: `needs:${i + 1}`, text })),
    ]
    for (const q of asked) if (!w.part.questions.some((one) => one.id === q.id)) w.part.questions.push({ ...q, page: null })
    const ideas = ideasOf(tree.features)
    if (ideas.length > 0) await w.api.call('specs.recovery.tree.change', { params, body: { changes: ideas.map((f) => ({ do: 'leave_out' as const, id: f.id, version: f.version })) } })
    w.save()
    w.say(`tree: ${tree.features.filter((f) => f.state === 'in').length} features, ${ideas.length} ideas left out, ${asked.length} questions`)
  }
  await longRun(s)
  await takeAreas(w)
}

// ---- existing ----

const runOf = (w: World): Promise<RecoveryRun> => w.api.call('specs.recovery.get', { params: { orgId: w.orgId, projectId: projectOf(w), runId: w.part.recoveryId! } })

async function areasOf(w: World): Promise<RecoveryArea[]> {
  const items: RecoveryArea[] = []
  for (let after: number | null = 0; after !== null; ) {
    const page: { items: RecoveryArea[]; next: number | null } = await w.api.call('specs.recovery.areas', { params: { orgId: w.orgId, projectId: projectOf(w), runId: w.part.recoveryId! }, query: { after, limit: 100 } })
    items.push(...page.items)
    after = page.next
  }
  return items
}

const cents = (usd: number): number => Math.max(1, Math.floor(usd * 100) / 100)

async function plan({ w, budgetLeft }: StepsOf): Promise<void> {
  const params = { orgId: w.orgId, projectId: projectOf(w) }
  const { items } = await w.api.call('specs.recovery.list', { params })
  const there = items.find((r) => !isOver(r))
  w.part.recoveryId = (there ?? (await w.api.call('specs.recovery.create', { params, body: { budgetUsd: cents(budgetLeft()) } }))).id
  w.save()
  // one that was paused while it read goes on where it was
  if ((await runOf(w)).state === 'paused') await goOnWith(w, budgetLeft())
  const run = await whileRun(w, isPlanned)
  if (run.state === 'failed') throw new Failed(wordsOf(run.error ? REPOSITORY_ERROR_KEYS[run.error] : 'specs.recovery.repository.internal'))
  if (run.state === 'paused') throw whyPaused(w, run)
  if (run.treeVersion !== undefined) {
    // WHL-1: it read the whole product, and its areas are cut once somebody approved the tree
    const { features, isNew } = await w.api.call('specs.recovery.tree.get', { params: { ...params, runId: run.id } })
    const own = features.filter((f) => f.state === 'in').length
    if (own === 0) throw new Failed(`The tree has no feature: there is ${isNew ? 'nothing' : 'no code'} to write about`)
    w.say(`read: ${own} features, ${run.files} files, $${run.spentUsd.toFixed(2)}`)
    return
  }
  const areas = run.areas.waiting + run.areas.running + run.areas.done
  if (areas === 0) throw new Failed('The plan has no area: there is no code to write about')
  w.say(`planned: ${areas} areas, ${run.files} files${run.estimate ? '' : ', no estimate'}`)
}

/** Its files are being counted, or a run with a tree reads the product. */
const isPlanned = (run: RecoveryRun): boolean => run.state === 'planning' || run.state === 'reading'

/** Has a paused run go on, with what this program may still spend: what was at work when it paused was paid too, so its own limit may be reached. */
async function goOnWith(w: World, leftUsd: number): Promise<void> {
  const run = await runOf(w)
  const params = { orgId: w.orgId, projectId: projectOf(w), runId: run.id }
  const budgetUsd = cents(leftUsd + run.spentUsd)
  if (run.pause === 'budget' || (run.budgetUsd !== null && run.budgetUsd < budgetUsd)) await w.api.call('specs.recovery.setBudget', { params, body: { budgetUsd } })
  if ((await runOf(w)).state === 'paused') await w.api.call('specs.recovery.continue', { params })
}

/** Why a run that paused by itself does not go on, as its page says it. */
function whyPaused(w: World, run: RecoveryRun): Error {
  const why = wordsOf(PAUSE_KEYS[run.pause ?? 'person'])
  if (run.pause && RUN_LIMITS.has(run.pause)) return new Stopped(why)
  const last = w.part.requests.findLast((r) => r.ended === 'failed' || r.ended === 'stopped')
  return new Failed([why, last?.why].filter(Boolean).join(' '))
}

/** Looks at the long run until `goesOn` says no. When the money is gone or a person stops, the run is paused first. */
async function whileRun(w: World, goesOn: (run: RecoveryRun) => boolean, look?: () => Promise<void>): Promise<RecoveryRun> {
  let last = { mark: '', at: w.now() }
  let told = w.now()
  for (;;) {
    const run = await runOf(w)
    const before = w.part.requests.length
    await look?.()
    if (!goesOn(run)) return run
    if (w.part.requests.length > before) told = w.now()
    else if (w.now() - told > TELL_MS) {
      told = w.now()
      const { done, waiting, running } = run.areas
      // the platform adds up an area once it is written; the model costs all the time
      w.save()
      if (isPlanned(run)) w.say(`it reads the product, $${w.part.usd.toFixed(2)}`)
      else w.say(waiting + running > 0 ?`at work: ${done} of ${done + waiting + running} areas, $${w.part.usd.toFixed(2)}` : `every area is written, their rules are read beside the code, $${w.part.usd.toFixed(2)}`)
    }
    const mark = `${run.areasMark}:${run.spentUsd}:${run.state}`
    if (mark !== last.mark) last = { mark, at: w.now() }
    try {
      goOn(w)
      if (w.now() - last.at > STILL_MS) throw new Failed('The run did nothing for 40 minutes')
    } catch (error) {
      if (run.allowed.includes('pause')) await w.api.call('specs.recovery.pause', { params: { orgId: w.orgId, projectId: projectOf(w), runId: run.id } })
      throw error
    }
    await w.sleep(LOOK_MS)
  }
}

const AREA_LIMITS: ReadonlySet<string> = new Set(['timeout', 'cost_limit', 'running_limit', 'context_full', 'canceled'])

type SeenArea = RecoveryArea & { begun: number | null }

/** One request for each try of an area, as its line on the page says it. */
async function keepAreas(w: World, seen: Map<string, SeenArea>): Promise<void> {
  for (const area of await areasOf(w)) {
    const before = seen.get(area.id)
    // `startedAt` is that of the first try: of a later one, when it was first seen at work
    const begun = area.state !== 'running' ? (before?.begun ?? null) : before?.state === 'running' ? before.begun : w.now()
    seen.set(area.id, { ...area, begun: area.state === 'running' ? begun : null })
    const isDone = area.state === 'done'
    const hasFailed = area.lastError !== null && area.tries > (before?.tries ?? 0) - (before?.lastError ? 0 : 1)
    const id = `${area.id}:${area.tries}`
    if ((!isDone && !hasFailed) || area.state === 'running' || w.part.requests.some((r) => r.id === id)) continue
    const earlier = w.part.requests.filter((r) => r.id.startsWith(`${area.id}:`))
    const cost = area.costUsd - earlier.reduce((sum, r) => sum + r.usd, 0)
    const from = earlier.length === 0 && area.startedAt ? Date.parse(area.startedAt) : begun
    const model = !isDone && maybeOfProvider(area.lastError) ? await modelProblem(w, from ?? w.now()) : null
    // the overview is there since the map was drawn, and gets its text as suggestions
    const suggested = area.page?.suggested ?? 0
    const request: RunRequest = {
      id,
      what: `Write the pages of ${area.name}`,
      ended: isDone ? (area.documents + suggested > 0 ? 'written' : 'nothing') : AREA_LIMITS.has(area.lastError!) || model?.code === RUN_BUDGET ? 'stopped' : 'failed',
      why: isDone ? null : [wordsOf(areaErrorKey(area.lastError!)), model?.what].filter(Boolean).join(' '),
      code: isDone ? null : (model?.code ?? area.lastError),
      seconds: from === null ? 0 : Math.max(0, Math.round(((area.finishedAt ? Date.parse(area.finishedAt) : w.now()) - from) / 1_000)),
      usd: Math.max(0, Math.round(cost * 1e6) / 1e6),
      steps: [],
    }
    w.part.requests.push(request)
    w.save()
    w.say(`${request.what}: ${request.ended}${request.why ? ` (${request.why})` : `, ${area.documents} pages${suggested > 0 ? ` and ${suggested} suggestions` : ''}`}, ${(request.seconds / 60).toFixed(1)} min, $${request.usd.toFixed(2)}`)
  }
}

const RUN_LIMITS: ReadonlySet<string> = new Set(['budget', 'daily_limit'])

async function longRun({ w, budgetLeft }: StepsOf): Promise<void> {
  const params = { orgId: w.orgId, projectId: projectOf(w), runId: w.part.recoveryId! }
  const seen = new Map<string, SeenArea>()
  let run = await runOf(w)
  goOn(w)
  if (run.state === 'paused') {
    await goOnWith(w, budgetLeft())
    run = await whileRun(w, isPlanned)
  }
  if (run.state === 'planned') {
    // WHL-3: one approval of the tree in place of one start for every area
    if (run.treeVersion !== undefined) await w.api.call('specs.recovery.tree.approve', { params, body: { version: run.treeVersion, budgetUsd: cents(budgetLeft() + run.spentUsd) } })
    else await w.api.call('specs.recovery.start', { params })
  }
  run = await whileRun(w, (r) => r.state === 'running' || isPlanned(r), () => keepAreas(w, seen))
  await keepAreas(w, seen)
  if (run.state === 'paused') throw whyPaused(w, run)
  if (run.state !== 'done') throw new Failed(run.error ? wordsOf(REPOSITORY_ERROR_KEYS[run.error]) : 'The run was stopped')
}

/** **Create documents** on every area, with what the dialog ticks, and then the text of all of them. */
async function takeAreas(w: World): Promise<void> {
  const projectId = projectOf(w)
  for (const area of await areasOf(w)) {
    if (area.documents === area.created) continue
    const { items } = await w.api.call('specs.recovery.documents', { params: { orgId: w.orgId, projectId, runId: w.part.recoveryId!, areaId: area.id } })
    const chosen = new Set(chosenFirst(items, w.userId))
    const names = new Map(items.map((d) => [documentKey(d), d.title]))
    try {
      const result = await createDocuments(items.filter((d) => chosen.has(documentKey(d))), {
        create: async (d) => (await w.api.call('specs.agentChats.apply', { params: { orgId: w.orgId, chatId: d.chatId!, messageId: d.messageId }, body: { proposalId: d.proposalId } })).proposal.applied?.skipped ?? 0,
        onStep: () => {},
        going: () => !w.isInterrupted(),
        wait: (seconds) => w.sleep(seconds * 1_000),
      })
      for (const key of result.refused) note(w, names.get(key)!, { code: 'name_taken', what: 'A page with its name is there already, so it was not created' })
      for (const [key, missing] of Object.entries(result.short)) note(w, names.get(key)!, { code: 'text_missing', what: `${missing} of its sections did not arrive in the page` })
      w.say(`${area.name}: ${result.created.length} pages created`)
    } catch (error) {
      note(w, area.name, refusalOf(error))
    }
    for (const d of items) if (!chosen.has(documentKey(d)) && !d.created) note(w, d.title, d.sameAs ? { code: 'same_as', what: `It is the same as "${d.sameAs}", so it was not created` } : { code: 'rules_open', what: `${d.rulesOpen} of its rules were not checked with the code, so it was not created` })
    if (w.isInterrupted()) throw new Stopped('Stopped by hand')
  }
  w.say(`${await acceptAll(w, projectId)} suggestions accepted`)
}

// ---- change ----

async function meetingOf(w: World): Promise<{ params: { orgId: string; projectId: string; fileId: string } }> {
  const params = { orgId: w.orgId, projectId: projectOf(w) }
  const file = (await all((cursor) => w.api.call('specs.knowledge.project.list', { params, query: { limit: 100, ...(cursor ? { cursor } : {}) } }))).find((f) => f.name === MEETING)
  if (!file) throw new Failed(`${MEETING} is not in Knowledge`)
  return { params: { ...params, fileId: file.id } }
}

async function readMeeting(w: World): Promise<void> {
  const { params } = await meetingOf(w)
  let points = await w.api.call('specs.meetings.get', { params })
  for (let tries = 1; points.reading?.state !== 'done'; tries++) {
    goOn(w)
    const begun = w.now()
    if (points.reading?.state !== 'reading') points = await w.api.call('specs.meetings.read', { params, body: {} })
    while (points.reading?.state === 'reading') {
      goOn(w)
      if (w.now() - begun > STILL_MS) throw new Failed('Reading the meeting did not end within 40 minutes')
      await w.sleep(LOOK_MS)
      points = await w.api.call('specs.meetings.get', { params })
    }
    const end = await keepReading(w, points, w.now() - begun, begun)
    if (points.reading?.state !== 'done' && tries >= TRIES) throw new Failed(end)
  }
  await findCases(w, params, points)
}

/**
 * SOU-4: an agent goes through the cases of what was decided, as soon as the meeting was read. With `specs.full_depth` off no decision has any.
 * Decisions where it stopped for good can be taken over all the same.
 */
async function findCases(w: World, params: { orgId: string; projectId: string; fileId: string }, read: MeetingPoints): Promise<void> {
  let { points } = read
  if (!points.some((p) => p.cases)) return
  for (let tries = 1; ; tries++) {
    const begun = w.now()
    while (casesSoFar(points).looking > 0) {
      goOn(w)
      if (w.now() - begun > STILL_MS) throw new Failed('Going through the cases did not end within 40 minutes')
      await w.sleep(LOOK_MS)
      points = (await w.api.call('specs.meetings.get', { params })).points
    }
    const { none, stopped, problem } = casesSoFar(points)
    const isDone = none + stopped === 0
    const model = isDone ? null : await modelProblem(w, begun)
    const why = isDone ? null : (model?.what ?? `Going through the cases of ${none + stopped} decisions stopped: ${problem?.reason ?? problem?.code ?? 'not begun'}`)
    const criteria = points.flatMap((p) => p.criteria).length
    const asked = questionsIn(points, 'open').length
    w.part.requests.push({ id: `cases:${w.part.requests.length + 1}`, what: `Cases of ${MEETING}`, ended: !isDone ? (model?.code === RUN_BUDGET ? 'stopped' : 'failed') : criteria + asked > 0 ? 'written' : 'nothing', why, code: isDone ? null : (model?.code ?? problem?.code ?? 'internal'), seconds: Math.round((w.now() - begun) / 1_000), usd: 0, steps: [] })
    w.save()
    w.say(`Cases of ${MEETING}: ${why ?? `${criteria} criteria, ${asked} questions`}`)
    if (isDone || tries >= TRIES) return
    goOn(w)
    points = (await w.api.call('specs.meetings.cases', { params, body: {} })).points
  }
}

/** One request for each time that the agent read it. Answers why it did not come to the end. */
async function keepReading(w: World, points: MeetingPoints, ms: number, begun: number): Promise<string> {
  const reading = points.reading
  const isDone = reading?.state === 'done'
  const job = reading?.jobId ? await w.api.call('specs.agentJobs.get', { params: { orgId: w.orgId, jobId: reading.jobId } }).catch(() => null) : null
  const model = isDone ? null : await modelProblem(w, begun)
  const code = model?.code ?? reading?.problem?.reason ?? reading?.problem?.code ?? 'internal'
  const why = model?.what ?? `Reading the meeting stopped: ${code}`
  w.part.requests.push({
    id: `${reading?.jobId ?? 'meeting'}:${w.part.requests.length + 1}`,
    what: `Read ${MEETING}`,
    ended: isDone ? (points.points.length > 0 ? 'written' : 'nothing') : model?.code === RUN_BUDGET ? 'stopped' : 'failed',
    why: isDone ? null : why,
    code: isDone ? null : code,
    seconds: Math.round(ms / 1_000),
    usd: (job as { costUsd?: number | null } | null)?.costUsd ?? 0,
    steps: [],
  })
  w.save()
  w.say(`Read ${MEETING}: ${isDone ? `${points.points.length} points` : why}`)
  return why
}

/** Each point is written into a page of its own, so many together do not end before a request does on a busy machine */
const SUGGESTED_AT_ONCE = 10

async function takeMeeting(w: World): Promise<void> {
  const { params } = await meetingOf(w)
  const { points } = await w.api.call('specs.meetings.get', { params })
  // a decision brings its criteria
  const wanted = points.filter((p) => p.ticked && p.maySuggest && p.result === null)
  const size = wanted.some((p) => p.criteria.length > 0) ? TAKE_AT_ONCE : SUGGESTED_AT_ONCE
  for (let i = 0; i < wanted.length; i += size) await w.api.call('specs.meetings.suggest', { params, body: { points: wanted.slice(i, i + size).map((p) => p.id) } })
  const after = (await w.api.call('specs.meetings.get', { params })).points
  for (const p of after) {
    for (const x of [p, ...p.criteria]) if (x.problem) note(w, ('short' in x && x.short) || x.text.slice(0, 80), { code: x.problem, what: 'It could not be suggested' })
    // who plays the person knows no more than the meeting said: what it left open stays a question of its page (answers.ts)
    const page = p.place?.type === 'page' ? p.place.documentId : null
    for (const q of questionsIn([p], 'open')) if (!w.part.questions.some((one) => one.id === q.id)) w.part.questions.push({ id: q.id, page, text: `${p.short}: ${q.text}` })
  }
  await untilPagesLookedAt(w, projectOf(w))
  const taken = await acceptAll(w, projectOf(w))
  const criteria = wanted.flatMap((p) => p.criteria).length
  w.say(`${wanted.length} of ${points.length} points suggested${criteria > 0 ? ` with ${criteria} criteria` : ''}, ${taken} suggestions accepted`)
  w.part.places += taken + (await changeEverywhere(w, projectOf(w)))
}

// ---- page ----

async function onePage(w: World): Promise<void> {
  let answer = w.part.chatId ? await lastAnswer(w, w.part.chatId, WORDS.page) : null
  // what a run that was stopped had asked for is asked for again, before anybody says that nothing came of it
  let isFromBefore = answer !== null
  let text: string = WORDS.page
  let failures = 0
  let still = 0
  for (let turn = 0; ; turn++) {
    if (answer) {
      const taken = await takeOver(w, w.part.chatId!, answer)
      failures = taken === 0 && ['failed', 'stopped'].includes(endedAs(answer)) ? failures + 1 : 0
      orGiveUp(w, answer, failures)
      if (answersCard(answer) && turn < TURNS_MAX) {
        answer = await answerQuestions(w, w.part.chatId!, answer)
        isFromBefore = false
        continue
      }
      still = taken > 0 ? 0 : still + 1
      const more = still < TRIES && turn < TURNS_MAX ? goOnBody(answer) : null
      if (more) {
        answer = await ask(w, w.part.chatId!, more, more.text!)
        isFromBefore = false
        continue
      }
      // the first answer may write the page and ask something, and the second one only say thank you
      if (failures === 0 && (taken > 0 || w.part.requests.some((r) => r.ended === 'written'))) return
      if (failures === 0 && !isFromBefore) {
        if (text === WORDS.written) throw new Failed('No page was written, also after a second request')
        text = WORDS.written
      }
      isFromBefore = false
    }
    if (!w.part.chatId) {
      w.part.chatId = await newChat(w, projectOf(w))
      w.save()
    }
    answer = await ask(w, w.part.chatId, { text }, text)
  }
}

// ---- all of them ----

type Steps = { [P in RunPart]: { [S in Exclude<(typeof STEPS)[P][number], 'export'>]: (s: StepsOf) => Promise<void> } }

/** What each step does. The step `export` is the same for all parts (export.ts). */
export const DO: Steps = {
  new: { load: (s) => s.load({ without: [MEETING] }), write: getStarted },
  existing: { load: (s) => s.load({ without: [] }), plan, write: longRun, 'take-over': ({ w }) => takeAreas(w) },
  change: { load: (s) => s.load({ without: [] }), read: ({ w }) => readMeeting(w), 'take-over': ({ w }) => takeMeeting(w) },
  page: { load: (s) => s.load({ without: [MEETING] }), ask: ({ w }) => onePage(w) },
}
