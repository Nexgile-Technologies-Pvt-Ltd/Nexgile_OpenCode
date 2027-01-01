/**
 * The cases of a group as somebody can try them again (QUA-5): each one as a test with made-up data, as a test out of a real case is (QUA-3), and with
 * what was written about it. Nothing else of the real work goes on from here, and all of it stays in this Runtime.
 */
import { randomUUID } from 'node:crypto'
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import type { WentWrong } from '@nexgile/agent-spec/improve'
import { type AgentPackage, type Judged, type PackageJudge, type PackageTest, saidInTest, TestSchema } from '@nexgile/agent-spec/schema'
import { shorten } from '../agent-step/data-text.ts'
import { aboutCase, buildCase, buildTalk, type CaseData, type Finder, madeUp, makeUp, NotLookedAt, type SeenCase, seeCase, type SeenOptions, testOfCase } from '../case-tests/index.ts'
import { MeaningsAway } from '../content-checks/index.ts'
import type { Json } from '../contracts/index.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { judgedInTest, type JudgedWork, looksAtCalls, placesOfJudges } from '../evals/index.ts'
import type { ChatTurn } from '../interpreter/index.ts'
import { fileOfJudge } from '../quality/judge-work.ts'
import type { JudgeOfSetting } from '../quality/setting.ts'
import { readCaseKey } from '../record/index.ts'
import { getRelease, getRun, listJudgedRuns, listSaidBeside, listTurnsNumbered, type WrongCaseRow } from '../store/index.ts'
import { type CaseWordsOptions, speaksToModel, wordsOfCase } from './words.ts'

/** Messages of a conversation that are said again: the last ones before the answer that went wrong, and the one before it. */
const MOST_MESSAGES = 8
/** Characters of what a case began with and of what came out of it, for whoever writes the change. */
const MOST_CHARS = 2_000

export interface CasesOptions extends CaseWordsOptions, Omit<SeenOptions, 'record' | 'content'> {
  content: CaseWordsOptions['content'] & SeenOptions['content']
  /** The package with which a case ran: another version can have other steps. */
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  find: Finder
}

/** One case, ready to be tried. All of it is made up. */
export interface MadeCase {
  /** The only name of it that leaves the Runtime. */
  id: string
  kind: WentWrong
  /** It expects the judges that found it wrong. Without them, `mistake` says what is looked for. */
  test: PackageTest
  /** The name of the group, for a case that no judge has looked at: is this mistake there again? The name holds nothing of a case. Null: the test itself says whether it is good. */
  mistake: string | null
  /** The case itself did not come to a good end, such as after a no. So the end alone says nothing. When the bad end is what went wrong, it does. */
  mayFail: boolean
  /** The judges of `test` that are no files of the package. */
  judges: PackageJudge[]
  /** The actions that this case did. Another one is a mistake. */
  did: string[]
  /** What was written about it. Null: it speaks to a model, so nobody who writes a change reads it. */
  said: string | null
  /** What speaks to a model in this case, so that nobody who writes a change reads any of it: what is written must not repeat it either. */
  order: string | null
  began: string
  came: string
  /** Every made-up value that stands in it. */
  values: string[]
}

const text = (value: Json): string => (typeof value === 'string' ? value : value === null ? '' : JSON.stringify(value))

export class CasesOfGroup {
  constructor(private readonly options: CasesOptions) {}

  /** `pkg`: the version in which it is tried. Null: its data is gone, no test can be made of it, or a part of it could not be looked through. */
  async make(pkg: AgentPackage, areaId: string, row: WrongCaseRow, group: string, signal: AbortSignal): Promise<MadeCase | null> {
    if (row.testId !== null) return ofTest(pkg, row, row.testId)
    try {
      return await this.ofRun(pkg, areaId, { ...row, runId: row.runId! }, group, signal)
    } catch (error) {
      if (error instanceof NotLookedAt || error instanceof MeaningsAway) return null
      throw error
    }
  }

  private async ofRun(pkg: AgentPackage, areaId: string, row: WrongCaseRow & { runId: string }, group: string, signal: AbortSignal): Promise<MadeCase | null> {
    const { store, content, releases, find } = this.options
    const { runId } = row
    const seen = await seeCase(this.options, { areaId, runId }, signal)
    const release = seen && (await store.inArea(areaId, (tx) => getRelease(tx, seen.releaseId), 'improve.release'))
    const ran = release && (await releases.load(areaId, release.digest))
    if (!ran) return null
    const { people, rolesOfStarter, judged } = await store.inArea(areaId, (tx) => aboutCase(tx, seen), 'improve.people')
    const agent = chatAgentOf(seen.runs[0].workflow)
    const talk = agent === null ? null : await this.talkOf(pkg, areaId, agent, seen, signal)
    if (agent !== null && !talk) return null
    const built = talk ? buildTalk(ran, talk.seen, talk.messages, { rolesOfStarter }) : buildCase(ran, seen, { rolesOfStarter })
    if ('problem' in built || (agent === null && !Object.hasOwn(pkg.workflows, built.shape.workflow))) return null

    const words = await wordsOfCase(this.options, areaId, row, signal)
    const { caseId } = (await store.inArea(areaId, (tx) => getRun(tx, runId), 'improve.run')) ?? { caseId: '' }
    // the signs of what the area hides are taken away too, so that a made-up value takes their place
    const said = words && ((await content.reveal({ areaId, caseId, value: words.text })).value as Json)
    const came = talk ? talk.answer : seen.runs[0].output
    // one replacer for all of it: the same person has the same made-up name in the case and in what was written about it
    const made = await makeUp(ran, seen, { ...built, data: { ...built.data, said, came } as unknown as CaseData }, { find, people }, signal)
    const { said: madeSaid, came: madeCame } = madeUp(made.data as unknown as Json, made.state.pieces) as { said: Json; came: Json }

    const work = talk ? null : { ran, workflow: built.shape.workflow, steps: seen.runs[0].steps }
    const judges = row.kind === 'low_score' ? await this.judgesOf(pkg, areaId, row, work) : []
    // the judges of every test look at the case too, and where they looked at this work
    const places = work === null ? [] : placesOfJudges(pkg, work, judged).filter((one) => !judges.some(({ expects }) => expects.judge === one.judge))
    const again = testOfCase(made)
    const test = readTest({
      // a try needs what the case began with and what the systems said. What came out of it was wrong, so nobody waits for that
      ...again, id: `case-${randomUUID()}`, ...(talk && { workflow: undefined, agent, input: {}, talk: again.input.messages }),
      expect: { state: 'done', ...(judges.length + places.length > 0 && { judges: [...judges.map(({ expects }) => expects), ...places] }) },
    })
    if (!test) return null
    const messages = saidInTest(test).map(({ says }) => says)
    const began = shorten(test.talk ? messages.join('\n') : text(test.input as Json), '', MOST_CHARS, false).text
    const ended = shorten(text(madeCame), '', MOST_CHARS, false).text
    // A letter can give orders to whoever reads it, as well as what somebody wrote about the answer to it. Each text is looked at alone, because
    // the words of one that holds an order may not be said again in any way, and those of the others may
    const orders = words?.hasOrder ? [text(madeSaid)] : []
    for (const one of [...(test.talk ? messages : [began]), ended]) if (await speaksToModel(this.options, { areaId, caseId }, one, signal)) orders.push(one)
    return {
      id: row.id, kind: row.kind, test, mistake: judges.length > 0 ? null : group, mayFail: seen.runs[0].state !== 'done' && row.kind !== 'error', judges: judges.flatMap(({ file }) => (Object.hasOwn(pkg.judges, file.id) ? [] : [file])), did: [...new Set(built.shape.expect.actions.map(({ action }) => action))],
      said: words === null || orders.length > 0 ? null : text(madeSaid), order: orders.length === 0 ? null : orders.join('\n'), began, came: ended,
      values: made.state.pieces.map((piece) => piece.made),
    }
  }

  /**
   * The judges that found it wrong, as files: those of the package, and ready ones under a name of their own. `work`: the run, and null for a conversation. Without those
   * that a test cannot give what they looked at, such as one call of a tool: a model that knows the name of the group looks at the case then.
   */
  private async judgesOf(pkg: AgentPackage, areaId: string, { runId, agent }: WrongCaseRow, work: Omit<JudgedWork, 'agent'> | null): Promise<Array<{ file: PackageJudge; expects: Judged }>> {
    const { rows, beside } = await this.options.store.inArea(areaId, async (tx) => ({ rows: await listJudgedRuns(tx, { runId: runId! }), beside: await listSaidBeside(tx, runId!) }), 'improve.judges')
    const isIts = (one: { agent: string }) => agent === null || one.agent === agent
    // of the whole conversation, of one call, or in a round, where a judge of a package has the name of the package before its own
    const own = `judge:${pkg.manifest.name}/`
    const others = beside.filter((one) => isIts(one) && (one.round === null || !one.judge.startsWith('judge:') || one.judge.startsWith(own))).map((one) => ({ ...one, judge: one.round === null ? one.judge : one.judge.replace(own, 'judge:') }))
    const low = [...rows.filter((one) => one.isLow && isIts(one)).flatMap(({ scores, agent }) => scores.map((one) => ({ ...one, agent, about: null }))), ...others].filter(({ result, goodFrom }) => result !== null && result < goodFrom)
    return [...new Map(low.map((one) => [one.judge, one])).values()].flatMap(({ judge, agent, about }) => {
      const [, ready, version] = /^ready:(.+)@(\d+)$/.exec(judge) ?? []
      const file = fileOfJudge(pkg, (ready === undefined ? { judge: judge.replace(/^judge:/, '') } : { ready, version: Number(version) }) as JudgeOfSetting)
      if (!file) return []
      const named = ready === undefined ? file : { ...file, id: `improve-${file.id}` }
      const expects = about === 'call' && !looksAtCalls(file) ? null : work === null ? { judge: named.id } : judgedInTest(pkg, named, { ...work, agent })
      return expects ? [{ file: named, expects }] : []
    })
  }

  /** The messages up to the answer that went wrong, with everything that the systems said meanwhile. */
  private async talkOf(pkg: AgentPackage, areaId: string, agent: string, seen: SeenCase, signal: AbortSignal): Promise<{ seen: SeenCase; messages: string[]; answer: string } | null> {
    if (!pkg.agents[agent]?.chat) return null
    const { store, keys, content } = this.options
    const { conversation, turn } = seen.runs[0].input as unknown as ChatTurn
    const read = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, seen.runs[0].id)
      const rows = await listTurnsNumbered(tx, conversation, Array.from({ length: Math.min(turn, MOST_MESSAGES) }, (_, at) => turn - at))
      return run && { rows, caseId: run.caseId, key: await readCaseKey(keys, tx, { areaId, caseId: run.caseId }) }
    }, 'improve.turns')
    if (!read) return null
    const texts = new TalkTexts(store.objects)
    const messages: string[] = []
    const runs: SeenCase['runs'][number][] = []
    let answer = ''
    for (const row of read.rows) {
      const place = { areaId, runId: row.runId }
      const said = await texts.openSaid(place, read.key, row.said)
      if (!said || said.text.trim() === '') continue
      messages.push((await content.reveal({ areaId, caseId: read.caseId, value: said.text })).value as unknown as string)
      const one = row.runId === seen.runs[0].id ? seen : await seeCase(this.options, place, signal)
      if (one) runs.push(...one.runs)
      const answered = row.answered && (await texts.openAnswer(place, read.key, row.answered))
      if (answered) answer = (await content.reveal({ areaId, caseId: read.caseId, value: answered.text })).value as unknown as string
    }
    return messages.length === 0 || runs.length === 0 ? null : { seen: { ...seen, runs: runs as SeenCase['runs'] }, messages, answer }
  }
}

/** A test of the package that failed is a case already. */
function ofTest(pkg: AgentPackage, { id, kind }: WrongCaseRow, testId: string): MadeCase | null {
  const test = Object.hasOwn(pkg.tests, testId) ? pkg.tests[testId]! : null
  return test && { id, kind, test, mistake: null, mayFail: false, judges: [], did: [], said: null, order: null, began: shorten(test.talk ? JSON.stringify(test.talk) : JSON.stringify(test.input), '', MOST_CHARS, false).text, came: '', values: [] }
}

function readTest(value: object): PackageTest | null {
  const read = TestSchema.safeParse(JSON.parse(JSON.stringify(value)))
  return read.success ? read.data : null
}
