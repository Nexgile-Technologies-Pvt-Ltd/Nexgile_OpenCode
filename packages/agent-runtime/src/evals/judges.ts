/**
 * Everything that a test lets be judged (QUA-1): a program looks at the answer, or a model does. What neither of them can judge has no result,
 * and then the test could not run: nobody takes that for a bad answer, or for a good one.
 */
import {
  type AnyJudge, type Checked, type CodeJudge, hasFor, type Judgement, judgementsOf, judgeOf, type JudgePoint, type JudgeResult, type JudgedPlace, needsAnswer, placeOf, runCheck, sayCall, sayPlace, searchesIn, seenByProgram, severityOf, type SeenCall, type SeenMessage, type SeenWork, textsOfWork,
  titleOfCall, titleOfCheck,
} from '@nexgile/agent-spec/judges'
import { evaluate, type ExprValues } from '@nexgile/agent-spec/expr'
import { checkPlace, judgedPlace } from '@nexgile/agent-spec/places'
import { isNoText } from '@nexgile/agent-spec/files'
import { type AgentPackage, isProgram, modelLabelsOf, type PackageTest, rangeOfScale, skillOfFile } from '@nexgile/agent-spec/schema'
import { shorten } from '../agent-step/data-text.ts'
import { knowledgeOfAgents } from '../agent-step/from-package.ts'
import type { Json, Problem } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'
import { CannotTest } from './check.ts'
import { personalIn } from './personal.ts'
import type { Evidence, Failure, GivenFiles, Judge, Room, RunFacts } from './types.ts'
import { factsOf, toolsOf } from './work.ts'

export interface Judged {
  results: JudgeResult[]
  failures: Failure[]
  problem: Problem | null
  notes: string[]
  costUsd: string
}

interface Look {
  /** Undefined: it is not there in this run. */
  value: Json | undefined
  /** The same, as a model and a person may read it. */
  shown: Json
  /** What is not there. */
  missing: string
}

/** Without `judgeByProgram`, there is no sealed box: a judge that is a program of the package has no result. */
export type RoomForJudges = Pick<Room, 'evidence' | 'reveal'> & Partial<Pick<Room, 'judgeByProgram'>>

export async function judgeRun(pkg: AgentPackage, test: PackageTest, files: GivenFiles, room: RoomForJudges, runId: string, facts: Pick<RunFacts, 'shown' | 'output'>, judge: Pick<Judge, 'rate'> | undefined, signal: AbortSignal): Promise<Judged | null> {
  const wanted = judgementsOf(test, pkg)
  if (wanted.length === 0) return null
  const evidence = await room.evidence(runId)
  const one = new RunToJudge(pkg, test, new Map([...(evidence.files ?? []), ...files]), room, runId, facts, evidence)
  const done = await Promise.all(wanted.map((judgement) => one.judge(judgement, judge, signal)))
  const results = done.flatMap(({ result }) => (result ? [result] : []))
  return {
    results,
    failures: results.filter(({ good }) => good === false).map((result) => ({ check: 'judge', forbidden: false, step: null, message: sayFailure(result) })),
    problem: done.find(({ problem }) => problem !== null)?.problem ?? null,
    notes: done.flatMap(({ note }) => (note === null ? [] : [note])),
    costUsd: sum(results.map(({ costUsd }) => costUsd)),
  }
}

interface One {
  result: JudgeResult | null
  problem: Problem | null
  note: string | null
}

class RunToJudge {
  constructor(
    private readonly pkg: AgentPackage,
    private readonly test: PackageTest,
    private readonly files: GivenFiles,
    private readonly room: Omit<RoomForJudges, 'evidence'>,
    private readonly runId: string,
    private readonly facts: Pick<RunFacts, 'shown' | 'output'>,
    private readonly evidence: Evidence,
  ) {
    const { calls = [], talk } = evidence
    // a test with several messages gives the last answer to those who judge an answer, and a simulated conversation all of them
    const answerTo = facts.shown.said === undefined && talk ? talk.findLastIndex(({ by }) => by === 'person') + 1 : 0
    this.work = { tools: toolsOf(pkg, evidence.agents.map(({ agent }) => agent)), calls, talk: talk ?? this.oneAnswer(), ...(answerTo > 0 && { answerTo }) }
  }

  /** The one call that is judged, when it is one of real work. */
  private get call(): { number: number; call: SeenCall } | null {
    const { call: number } = this.facts.shown
    const call = number === undefined ? undefined : this.work.calls?.[number - 1]
    return call ? { number: number!, call } : null
  }

  /** What the judges see beside the answer. */
  private readonly work: Omit<SeenWork, 'facts'>

  /** Where there was no conversation, there was one question and one answer. */
  private oneAnswer(): SeenMessage[] {
    const { shown } = this.facts
    const did = [...new Set((this.evidence.calls ?? []).flatMap((call) => (call.state === 'done' ? [titleOfCall(call)] : [])))]
    return [{ by: 'person', text: this.said(shown.input) }, { by: 'agent', text: shown.output === null ? '' : this.said(shown.output), ...(did.length > 0 && { did }), ...this.lineOf(null) }]
  }

  /** The line of the record at which what is judged was written. */
  private lineOf(of: string | null): { event?: number; run?: string } {
    const { ended, agents } = this.evidence
    const step = of === null ? null : (/\bsteps\.([\w-]+)/.exec(of)?.[1] ?? null)
    const ofAgent = agents.findLast(({ isHelper }) => !isHelper)?.step
    const line = step !== null ? ended?.steps[step] : ((this.test.workflow === undefined ? undefined : ended?.run) ?? (ofAgent === undefined ? undefined : ended?.steps[ofAgent]) ?? ended?.run)
    return line ?? {}
  }

  /** What a judge points at, with its line in the record. A place in the answer is where the answer was written. */
  private place(point: JudgePoint | undefined, of: string | null): JudgedPlace | null {
    const place = placeOf(point, this.work)
    return place && place.event === undefined ? { ...place, ...this.lineOf(of) } : place
  }

  /** Why there is nothing here that this judge looks at, or null. Nobody uses badly what they do not have, and nobody forgets what nobody said. */
  private nothingFor({ needs }: AnyJudge): string | null {
    if (needs === undefined) return null
    const { calls = [], talk = [] } = this.work
    if (needs === 'search') return searchesIn(this.work).length > 0 ? null : 'nothing was searched for this answer'
    if (needs === 'talk') return talk.filter(({ by }) => by === 'person').length > 1 ? null : 'there was only one message'
    if (needs === 'tools' && calls.length > 0) return null
    const agents = this.evidence.agents.flatMap(({ agent }) => (Object.hasOwn(this.pkg.agents, agent) ? [this.pkg.agents[agent]!] : []))
    return hasFor(needs, agents, this.pkg) ? null : needs === 'tools' ? 'the agent has no tools' : 'the agent has no way to tell a person'
  }

  async judge(judgement: Judgement, judge: Pick<Judge, 'rate'> | undefined, signal: AbortSignal): Promise<One> {
    const { check, isNamed, known } = judgement
    const file = judgement.judge === null ? null : Object.hasOwn(this.pkg.judges, judgement.judge) ? this.pkg.judges[judgement.judge]! : undefined
    if (file === undefined) throw new CannotTest('bad_test', `The package has no judge "${judgement.judge}".`)
    const how = file ? judgeOf(file) : { kind: 'program' as const, id: '', title: titleOfCheck(check!), version: null, check: check! }
    if (!how) throw new CannotTest('bad_test', `This program does not know version ${file!.version} of the ready judge "${file!.ready}". A newer one does.`)

    const head = { judge: judgement.judge, title: how.title, version: how.version }
    const looksAtAnswer = how.kind !== 'program' || needsAnswer(how.check)
    // nobody has written anything, so a judge of every test has no work here
    if (!isNamed && this.evidence.agents.length === 0) return note(`${how.title}: nothing was judged, because no agent has finished its work in this run.`)
    const nothing = this.nothingFor(how)
    if (nothing !== null) {
      const message = `there is nothing to judge, because ${nothing}.`
      return isNamed ? noResult(head, how, 'nothing_to_judge', `T${message.slice(1)}`) : note(`${how.title}: nothing was judged, because ${nothing}.`)
    }
    const look = looksAtAnswer ? await this.look(judgement.of, how.kind) : null
    const only = this.call
    if (look && look.value === undefined && !isNamed) return note(`${how.title}: nothing was judged, because ${look.missing}.`)

    if (how.kind === 'program') {
      const calls = only ? [only.call] : (this.work.calls ?? [])
      const { tookMs, costUsd } = this.evidence
      const { good, reason, at }: Checked = look && look.value === undefined
        ? { good: false, reason: `There is nothing to look at: ${look.missing}.` }
        : runCheck(how.check, look?.value ?? null, this.evidence.tools.map(({ tool }) => tool), look?.shown ?? null, { calls, personalIn, ...(tookMs !== undefined && { tookMs }), ...(costUsd !== undefined && { costUsd }) })
      if (good === null) return isNamed ? noResult(head, how, 'nobody_knows', reason) : note(`${how.title}: nothing was judged. ${reason}`)
      const place = this.place(only ? { call: only.number } : at, judgement.of)
      return { result: { ...head, result: good ? 1 : 0, least: 0, most: 1, goodFrom: 1, good, ...howBad(how, good ? 1 : 0, 1), reason, asked: 0, costUsd: '0', ...(place && { at: place }) }, problem: null, note: null }
    }

    const { least, most } = rangeOfScale(how.scale)
    const goodFrom = Math.min(judgement.goodFrom ?? how.goodFrom, most)
    const none = (code: string, message: string, asked = 0, costUsd = '0'): One => noResult(head, { ...how, goodFrom }, code, message, asked, costUsd)
    if (!judge && how.kind === 'model') return none('no_judge', 'No model is set up for judgements: the settings name none with the role "judge".')
    if (how.kind === 'model' && how.needsKnown && known === null) return none('bad_test', 'It compares with the answer that is known to be right, and the test has none. Write it into "known".')
    const unread = look && this.fileWithoutText(look.shown)
    if (unread) return none('judge_cannot_read', `The answer is the file "${unread}", and nobody can read its text.`)
    if (how.kind === 'code') return this.byProgram(how, goodFrom, judgement, look!, signal, none, head)
    const agents = this.evidence.agents.map(({ agent }) => agent)
    const shown = look!.value === undefined ? null : look!.shown
    const seen = textsOfWork(how.sees, { ...this.work, facts: [...(this.evidence.facts ?? []), ...factsOf(how.sees.includes('input') ? null : this.withTexts(this.facts.shown.input), this.work.calls ?? [])] })
    const rated = await judge!.rate(
      {
        judge: { ...how, goodFrom }, known, writers: this.evidence.models, labels: modelLabelsOf(Object.values(this.pkg.agents)), ...(seen.length > 0 && { seen }),
        ...(how.bySentences
          ? { answer: this.withTexts(judgement.of === null && shown !== null ? (this.facts.shown.said ?? shown) : shown, 'alone'), input: this.withTexts(this.facts.shown.given ?? this.facts.shown.input), told: toldTo(this.pkg, agents), read: this.sources() }
          : { answer: only ? sayCall(only.call, only.number) : this.withTexts(shown), ...(only && { call: true as const }), ...(judgement.of === null && this.facts.shown.said !== undefined && { talk: true as const }), input: this.withTexts(this.facts.shown.input), told: how.sees.includes('instructions') ? toldTo(this.pkg, agents) : null, read: how.sees.includes('sources') ? this.read() : null }),
      },
      signal,
    )
    if (rated.kind === 'none') return none(rated.code, rated.message, rated.asked, rated.costUsd)
    const { result, asked, costUsd } = rated
    const at = this.place(only ? { call: only.number } : rated.at, judgement.of)
    const reason = look!.value === undefined && asked === 0 ? `There is nothing to judge: ${look!.missing}.` : `${sayPlace(at, this.work)}${rated.reason}`
    return { result: { ...head, result, least, most, goodFrom, good: result >= goodFrom, ...howBad(how, result, goodFrom), reason, asked, costUsd, ...(at && { at }) }, problem: null, note: null }
  }

  /** A program of the package (EVA-5). It sees what a model would see: a sign stands for each value that the area hides. */
  private async byProgram(how: CodeJudge, goodFrom: number, { of, known }: Judgement, look: Look, signal: AbortSignal, none: (code: string, message: string) => One, head: Pick<JudgeResult, 'judge' | 'title' | 'version'>): Promise<One> {
    const { least, most } = rangeOfScale(how.scale)
    const said = (result: number, reason: string, at: JudgedPlace | null): One =>
      ({ result: { ...head, result, least, most, goodFrom, good: result >= goodFrom, ...howBad(how, result, goodFrom), reason, asked: 0, costUsd: '0', ...(at && { at }) }, problem: null, note: null })
    if (look.value === undefined) return said(least, `There is nothing to look at: ${look.missing}.`, null)
    if (!this.room.judgeByProgram) return none('no_box', 'There is no box here.')
    const program = this.pkg[how.language][how.script]
    if (program === undefined) throw new CannotTest('bad_test', `The package has no program "${how.script}" for the judge "${how.id}".`)
    const only = this.call
    const agents = this.evidence.agents.map(({ agent }) => agent)
    const seen = seenByProgram(how.sees, {
      output: this.withTexts(look.shown), known, input: this.withTexts(this.facts.shown.input), instructions: toldTo(this.pkg, agents), sources: how.sees.includes('sources') ? this.read() : [],
      work: { ...this.work, facts: [...(this.evidence.facts ?? []), ...factsOf(how.sees.includes('input') ? null : this.withTexts(this.facts.shown.input), this.work.calls ?? [])] }, ...(only && { call: only.number }),
    })
    const judged = await this.room.judgeByProgram(this.runId, { how, program, seen }, signal)
    if (judged.kind === 'none') return none(judged.code, judged.message)
    const { result, reason, at: point } = judged.mark
    const at = this.place(only ? { ...point, call: only.number } : point, of)
    return said(result, `${sayPlace(at, this.work)}${reason}`, at)
  }

  /** What `of` means in this run. Without it, the whole output, or what the agents have written when the workflow has none. */
  private async look(of: string | null, by: AnyJudge['kind']): Promise<Look> {
    const { facts, test, evidence } = this
    const { checked, call } = facts.shown
    if (of === null && by === 'program' && checked !== undefined) return { value: facts.output, shown: checked, missing: '' }
    if (of === null && call !== undefined) return { value: facts.output, shown: checked ?? null, missing: '' }
    if (of === null) {
      const hasOutput = test.workflow === undefined || this.pkg.workflows[test.workflow]?.output !== undefined
      const written = Object.fromEntries(evidence.agents.map(({ step, output }) => [step, output]))
      const shown = hasOutput ? facts.shown.output : Object.keys(written).length === 0 ? null : written
      if (shown === null) return { value: undefined, shown: null, missing: 'the run has given nothing' }
      return { value: hasOutput ? facts.output : await this.room.reveal(this.runId, shown), shown, missing: '' }
    }
    const place = judgedPlace(of, test, this.pkg)
    const { checked: read, errors } = place ? checkPlace(place) : { checked: null, errors: [] }
    if (read?.form !== 'expression') throw new CannotTest('bad_test', `Nobody can look at ${of} in the test "${test.id}". ${errors[0]?.message ?? ''}`.trim())
    const at = (values: ExprValues): Json | undefined => {
      const result = evaluate(read.checked, values)
      if (result.ok) return result.value
      if (result.problem.code === 'missing') return undefined
      throw new CannotTest('bad_test', `${of} cannot be read: ${result.problem.message}`)
    }
    const steps = Object.fromEntries(Object.entries(evidence.steps).map(([key, output]) => [key, { output }]))
    const shown = at({ input: facts.shown.input, output: facts.shown.output, steps })
    if (shown === undefined || shown === null) return { value: undefined, shown: null, missing: `${of} is not there` }
    return { value: (await this.room.reveal(this.runId, shown)) ?? null, shown, missing: '' }
  }

  private said = (value: Json): string => shorten(textIn(this.withTexts(value))).text
  private ofTools = (): Array<{ source: string; text: string }> => this.evidence.tools.map(({ agent, tool, input, output }) => ({ source: `what "${agent}" got from "${tool}" for ${short(JSON.stringify(input))}`, text: this.said(output) }))

  /** What they were given and what their tools have said, each as long as the agent has read it. */
  private read(): Array<{ source: string; text: string }> {
    return [...this.evidence.agents.map(({ agent, input }) => ({ source: `what "${agent}" was given`, text: this.said(input) })), ...this.ofTools()]
  }

  /** The same for a judge that holds each sentence against it, with what they know from the business map. What one agent writes to another one, and what an agent has said itself before, is no source. */
  private sources(): Array<{ source: string; text: string }> {
    const { agents, remembered = [] } = this.evidence
    return [
      ...agents.flatMap(({ agent, input, isHelper }) => (isHelper || input === this.facts.shown.input ? [] : [{ source: `what "${agent}" was given`, text: this.said(input) }])),
      ...this.ofTools(),
      ...knowledgeOfAgents(this.pkg, agents.map(({ agent }) => agent)).map(({ title, content }) => ({ source: `what the business map says: ${title}`, text: JSON.stringify(content) })),
      ...remembered.map(({ agent, texts }) => ({ source: `what "${agent}" has in its memory`, text: texts.join('\n\n') })),
    ]
  }

  /** The file whose number this is, when it has no text. */
  private fileWithoutText(value: Json): string | null {
    const file = typeof value === 'string' ? this.files.get(value) : undefined
    return file && file.text === undefined ? file.name : null
  }

  /** A file stands in a run as its number, and a judge reads its text. `alone`: without its name, which is no sentence. */
  private withTexts(value: Json, how?: 'alone'): Json {
    if (this.files.size === 0) return value
    if (typeof value === 'string') {
      const file = this.files.get(value)
      if (!file) return value
      return how ? (file.text ?? '') : { file: file.name, text: file.text ?? 'It has no text.' }
    }
    if (Array.isArray(value)) return value.map((item) => this.withTexts(item, how))
    return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, this.withTexts(item as Json, how)])) : value
  }
}

/** Characters of the files of one skill that a judge reads beside its text. */
const MOST_OF_FILES = 40_000

/** What else an agent can read in a skill (LIB-2): its notes, examples and tables. A program and a picture say nothing about how it is to answer. */
function textsOfSkill({ skillFiles }: AgentPackage, skill: string): string[] {
  let room = MOST_OF_FILES
  return Object.entries(skillFiles).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([id, content]) => {
    const { skill: of, path } = skillOfFile(id)
    if (of !== skill || isNoText(content) || isProgram(path)) return []
    if (content.length > room) return [`### ${path}\n(This file is left out here, because it is long.)`]
    room -= content.length
    return [`### ${path}\n${content}`]
  })
}

/** What these agents are told, in the words of the package. */
export function toldTo(pkg: AgentPackage, agents: readonly string[]): string {
  const parts = [...new Set(agents)].filter((id) => Object.hasOwn(pkg.agents, id)).map((id) => {
    const { title, role, instructions, skills = [], always_read: always = [] } = pkg.agents[id]!
    return [`# ${title}`, role, instructions, ...[...always, ...skills].flatMap((skill) => [`## ${skill}\n${pkg.skills[skill]?.body ?? ''}`, ...textsOfSkill(pkg, skill)])].map((part) => part.trim()).join('\n\n')
  })
  return parts.join('\n\n')
}

/** `code`: why there is no result. A judge that a test names has to say something, so the test could not run. */
function noResult(head: Pick<JudgeResult, 'judge' | 'title' | 'version'>, how: Pick<Exclude<AnyJudge, { kind: 'program' }>, 'scale' | 'goodFrom' | 'severity'> | Pick<Extract<AnyJudge, { kind: 'program' }>, 'kind' | 'severity'>, code: string, message: string, asked = 0, costUsd = '0'): One {
  const range = 'scale' in how ? { ...rangeOfScale(how.scale), goodFrom: how.goodFrom } : { least: 0, most: 1, goodFrom: 1 }
  return { result: { ...head, result: null, ...range, good: null, ...howBad(how, null, range.goodFrom), reason: message, asked, costUsd }, problem: { code, message: `"${head.title}" was not judged: ${message}` }, note: null }
}
/** Nothing for a judge that does not say how bad its results are: then all is as it was before. */
const howBad = ({ severity }: Pick<AnyJudge, 'severity'>, result: number | null, goodFrom: number): Pick<JudgeResult, 'severity'> => (severity ? { severity: severityOf(severity, result, goodFrom) } : {})
const note = (text: string): One => ({ result: null, problem: null, note: text })
const textIn = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
const short = (text: string): string => (text.length > 200 ? `${text.slice(0, 199).toWellFormed()}…` : text)
/** "Refund letter is complete: 1 of 3, and it is good from 3 on. It does not say by when." */
function sayFailure({ title, result, least, most, goodFrom, reason }: JudgeResult): string {
  return least === 0 && most === 1 ? `${title}: ${reason}` : `${title}: ${result} of ${most}, and it is good from ${goodFrom} on. ${reason}`
}
