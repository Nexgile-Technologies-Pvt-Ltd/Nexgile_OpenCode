/**
 * Everything that a test lets be judged (QUA-1): a program looks at the answer, or a model does. What neither of them can judge has no result,
 * and then the test could not run: nobody takes that for a bad answer, or for a good one.
 */
import { type Judgement, judgementsOf, judgeOf, type JudgeResult, needsAnswer, runCheck, titleOfCheck } from '@nexgile/agent-spec/judges'
import { evaluate, type ExprValues } from '@nexgile/agent-spec/expr'
import { checkPlace, judgedPlace } from '@nexgile/agent-spec/places'
import { isNoText } from '@nexgile/agent-spec/files'
import { type AgentPackage, isProgram, modelLabelsOf, type PackageTest, rangeOfScale, skillOfFile } from '@nexgile/agent-spec/schema'
import { shorten } from '../agent-step/data-text.ts'
import { knowledgeOfAgents } from '../agent-step/from-package.ts'
import type { Json, Problem } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'
import { CannotTest } from './check.ts'
import type { Evidence, Failure, GivenFiles, Judge, Room, RunFacts } from './types.ts'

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

export async function judgeRun(pkg: AgentPackage, test: PackageTest, files: GivenFiles, room: Pick<Room, 'evidence' | 'reveal'>, runId: string, facts: Pick<RunFacts, 'shown' | 'output'>, judge: Pick<Judge, 'rate'> | undefined, signal: AbortSignal): Promise<Judged | null> {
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
    private readonly room: Pick<Room, 'reveal'>,
    private readonly runId: string,
    private readonly facts: Pick<RunFacts, 'shown' | 'output'>,
    private readonly evidence: Evidence,
  ) {}

  async judge(judgement: Judgement, judge: Pick<Judge, 'rate'> | undefined, signal: AbortSignal): Promise<One> {
    const { check, isNamed, known } = judgement
    const file = judgement.judge === null ? null : Object.hasOwn(this.pkg.judges, judgement.judge) ? this.pkg.judges[judgement.judge]! : undefined
    if (file === undefined) throw new CannotTest('bad_test', `The package has no judge "${judgement.judge}".`)
    const how = file ? judgeOf(file) : { kind: 'program' as const, title: titleOfCheck(check!), version: null, check: check! }
    if (!how) throw new CannotTest('bad_test', `This program does not know version ${file!.version} of the ready judge "${file!.ready}". A newer one does.`)

    const head = { judge: judgement.judge, title: how.title, version: how.version }
    const looksAtAnswer = how.kind === 'model' || needsAnswer(how.check)
    // nobody has written anything, so a judge of every test has no work here
    if (!isNamed && this.evidence.agents.length === 0) return note(`${how.title}: nothing was judged, because no agent has finished its work in this run.`)
    const look = looksAtAnswer ? await this.look(judgement.of) : null
    if (look && look.value === undefined && !isNamed) return note(`${how.title}: nothing was judged, because ${look.missing}.`)

    if (how.kind === 'program') {
      const { good, reason } = look && look.value === undefined ? { good: false, reason: `There is nothing to look at: ${look.missing}.` } : runCheck(how.check, look?.value ?? null, this.evidence.tools.map(({ tool }) => tool), look?.shown ?? null)
      return { result: { ...head, result: good ? 1 : 0, least: 0, most: 1, goodFrom: 1, good, reason, asked: 0, costUsd: '0' }, problem: null, note: null }
    }

    const { least, most } = rangeOfScale(how.scale)
    const goodFrom = Math.min(judgement.goodFrom ?? how.goodFrom, most)
    const none = (code: string, message: string, asked = 0, costUsd = '0'): One => ({
      result: { ...head, result: null, least, most, goodFrom, good: null, reason: message, asked, costUsd },
      problem: { code, message: `"${how.title}" was not judged: ${message}` },
      note: null,
    })
    if (!judge) return none('no_judge', 'No model is set up for judgements: the settings name none with the role "judge".')
    if (how.needsKnown && known === null) return none('bad_test', 'It compares with the answer that is known to be right, and the test has none. Write it into "known".')
    const unread = look && this.fileWithoutText(look.shown)
    if (unread) return none('judge_cannot_read', `The answer is the file "${unread}", and nobody can read its text.`)
    const agents = this.evidence.agents.map(({ agent }) => agent)
    const shown = look!.value === undefined ? null : look!.shown
    const rated = await judge.rate(
      {
        judge: { ...how, goodFrom }, known, writers: this.evidence.models, labels: modelLabelsOf(Object.values(this.pkg.agents)),
        ...(how.bySentences
          ? { answer: this.withTexts(judgement.of === null && shown !== null ? (this.facts.shown.said ?? shown) : shown, 'alone'), input: this.withTexts(this.facts.shown.given ?? this.facts.shown.input), told: toldTo(this.pkg, agents), read: this.sources() }
          : { answer: this.withTexts(shown), ...(judgement.of === null && this.facts.shown.said !== undefined && { talk: true as const }), input: this.withTexts(this.facts.shown.input), told: how.sees.includes('instructions') ? toldTo(this.pkg, agents) : null, read: how.sees.includes('sources') ? this.read() : null }),
      },
      signal,
    )
    if (rated.kind === 'none') return none(rated.code, rated.message, rated.asked, rated.costUsd)
    const { result, asked, costUsd } = rated
    const reason = look!.value === undefined ? `There is nothing to judge: ${look!.missing}.` : rated.reason
    return { result: { ...head, result, least, most, goodFrom, good: result >= goodFrom, reason, asked, costUsd }, problem: null, note: null }
  }

  /** What `of` means in this run. Without it, the whole output, or what the agents have written when the workflow has none. */
  private async look(of: string | null): Promise<Look> {
    const { facts, test, evidence } = this
    if (of === null) {
      const hasOutput = test.workflow === undefined || this.pkg.workflows[test.workflow]?.output !== undefined
      const written = Object.fromEntries(evidence.agents.map(({ step, output }) => [step, output]))
      const shown = hasOutput ? facts.shown.output : Object.keys(written).length === 0 ? null : written
      if (shown === null) return { value: undefined, shown: null, missing: 'the run has given nothing' }
      return { value: hasOutput ? facts.output : await this.room.reveal(this.runId, shown), shown, missing: '' }
    }
    const place = judgedPlace(of, test, this.pkg)
    const { checked, errors } = place ? checkPlace(place) : { checked: null, errors: [] }
    if (checked?.form !== 'expression') throw new CannotTest('bad_test', `Nobody can look at ${of} in the test "${test.id}". ${errors[0]?.message ?? ''}`.trim())
    const at = (values: ExprValues): Json | undefined => {
      const result = evaluate(checked.checked, values)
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

const note = (text: string): One => ({ result: null, problem: null, note: text })
const textIn = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
const short = (text: string): string => (text.length > 200 ? `${text.slice(0, 199).toWellFormed()}…` : text)
/** "Refund letter is complete: 1 of 3, and it is good from 3 on. It does not say by when." */
function sayFailure({ title, result, least, most, goodFrom, reason }: JudgeResult): string {
  return least === 0 && most === 1 ? `${title}: ${reason}` : `${title}: ${result} of ${most}, and it is good from ${goodFrom} on. ${reason}`
}
