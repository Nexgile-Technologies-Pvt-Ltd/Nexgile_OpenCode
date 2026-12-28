/**
 * How a real case becomes a test in Studio (QUA-3, #2043): somebody makes a draft and looks through it, says what would have been right, a second
 * person agrees, and only then it leaves. docs/agents/case-tests.md is the page.
 *
 * - Repeat: the same request twice does once what it says. A run has one test that is not in Studio.
 * - Restart: everything stands in the database. A test that was on its way goes again, and Studio knows it by its number.
 * - Cancel: rejects with the reason of `signal`, and nothing was changed.
 */
import { randomUUID } from 'node:crypto'
import { type AgentPackage, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { CaseFiles } from '../agent-step/input-files.ts'
import { type ContentPolicy, type MeaningFinder, MeaningsAway } from '../content-checks/index.ts'
import { type Clock, CONTENT_MEANINGS, type ContentChecks, type JsonObject, type Stops } from '../contracts/index.ts'
import { type AreaActor, addCaseTest, agreeToCaseTest, type AreaTx, askForCaseTest, type CaseTestRow, type CaseTestWithBody, changeCaseTest, dropCaseTest, getCaseTest, getPersonInArea, getRelease, getRun, listCaseTests, listCaseTestsForStudio, listJudgedRuns, noteCaseTestLeaves, noteCaseTestSent, noteCaseTestWaits, returnCaseTest, rolesOf, type SeenCaseTest, sha256, type Store } from '../store/index.ts'
import { readCaseKey, type RuntimeKeys, type StoredRunRecord } from '../record/index.ts'
import { type AskedFor, type Body, closeBody, openBody } from './body.ts'
import { buildCase, canBeTest, type NoTestOf, type NotInTest } from './build.ts'
import { type Finder, NotLookedAt, strictFinder } from './finder.ts'
import { type MadeUpCase, makeUp, replacerOf, type Right, testFile, withRight } from './made-up-case.ts'
import { mapTexts, partsOf } from './marks.ts'
import { PackageTexts } from './package-texts.ts'
import type { Known } from './replace.ts'
import { seeCase, type SeenCase } from './seen.ts'
import { actionsOf, endsOf, replacedIn, type ShownCase, shownCase } from './shown.ts'

/** Longer than this nobody says what would have been right. A question to a judge is made of it. */
export const LONGEST_RIGHT = 800
/** Why it comes back after the second look. */
export const LONGEST_WHY_BACK = 2_000
const MINUTE = 60_000
/** Studio said no, or the area is stopped. Then it is asked again after a while. */
const LATER_MS = 60 * MINUTE

export interface CaseTestDeskOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  record: Pick<StoredRunRecord, 'each' | 'appendIn'>
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  files: CaseFiles
  content: Pick<ContentChecks, 'check' | 'reveal'>
  /** The own words of the area and of the package, and what the area wants to read as it is. */
  policyOf(areaId: string, of: { release: string }): Promise<ContentPolicy> | ContentPolicy
  meanings: MeaningFinder
  stops: Pick<Stops, 'covering'>
  /** Whether an administrator lets this area give out tests of its cases. */
  isOn(areaId: string): boolean
}

export interface OpenCaseTest {
  row: CaseTestRow
  /** Null: the data of its case is deleted, or its package is not there any more. */
  open: {
    shown: ShownCase
    notes: NotInTest[]
    /** Judges of the package that did not find the work of this run good. */
    judges: Body['judges']
    /** With the made-up values in the words of the person. */
    right: Right | null
    why: string | null
    asks: AskedFor[]
    file: string | null
  } | null
}

/**
 * Why something was not done. `gone`: there is no such run or test, or its data is deleted. `changed`: somebody else was faster. `own`: a second
 * person has to agree. `off`: the area gives out no cases.
 */
export type CaseTestProblem =
  | { problem: 'gone' | 'changed' | 'own' | 'off' | 'is_test' | 'nothing_there' | 'not_looked_at' | NoTestOf }
  /** What a person said does not fit to the case. */
  | { problem: 'not_usable'; field: 'text' | 'result' | 'actions' | 'unasked' | 'judge' | 'why'; message: string }
  /** Something of a real person is still in it. */
  | { problem: 'still_there'; texts: string[] }
  /** A rule of the area does not let it leave. `by`: the server or the topic that said it. */
  | { problem: 'refused'; by: string | null; reason: string | null }
  /** It is no test that a package can hold. */
  | { problem: 'no_test'; message: string }

interface Person {
  /** The person who does it. */
  by: string
}
export type CaseTestDone = { id: string; revision: number }

export class CaseTestDesk {
  constructor(private readonly options: CaseTestDeskOptions) {}

  isOn(areaId: string): boolean {
    return this.options.isOn(areaId)
  }

  // --- The draft ------------------------------------------------------------------------------------------------------------------------------

  /** Makes a draft of a run, or finds the one that somebody has made. */
  async make(areaId: string, { runId, by }: { runId: string } & Person, signal: AbortSignal): Promise<CaseTestDone | CaseTestProblem> {
    const { store, clock, record, files, content, releases } = this.options
    if (!this.isOn(areaId)) return { problem: 'off' }
    const found = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      const [open] = await listCaseTests(tx, { runIds: [runId], states: ['draft', 'asked', 'agreed'] })
      return run && { run, open, release: await getRelease(tx, run.releaseId), judged: await listJudgedRuns(tx, { runId }) }
    }, 'case_tests.look')
    if (!found?.release) return { problem: 'gone' }
    const { run, open, release, judged } = found
    if (open) return { id: open.id, revision: open.revision }
    if (run.isTest) return { problem: 'is_test' }
    const never = canBeTest(run)
    if (never) return { problem: never }
    const [pkg, seen] = await Promise.all([releases.load(areaId, release.digest), seeCase({ store, record, files, content }, { areaId, runId }, signal)])
    if (!seen) return { problem: 'gone' }
    if (!pkg) return { problem: 'no_workflow' }
    const { people, rolesOfStarter } = await store.inArea(areaId, (tx) => peopleOf(tx, seen), 'case_tests.people')
    const built = buildCase(pkg, seen, { rolesOfStarter })
    if ('problem' in built) return built
    const find = await this.finderOf(areaId, release.digest)
    const made = await whenLookedAt(() => makeUp(pkg, seen, built, { find, people }, signal))
    if ('problem' in made) return made
    const judges = new Map(judged.flatMap(({ scores }) => scores).flatMap(({ judge, title, result, goodFrom }) => {
      const file = judge.startsWith('judge:') ? judge.slice('judge:'.length) : null
      return file !== null && result !== null && result < goodFrom && Object.hasOwn(pkg.judges, file) ? [[file, title] as const] : []
    }))
    const id = randomUUID()
    const body: Body = { made, notes: built.notes, judges: [...judges].map(([judge, title]) => ({ judge, title })), right: null, why: null, asks: [], file: null }
    const closed = await this.close(areaId, { id, runId }, body)
    const kept = closed && (await store.inArea(areaId, (tx) => addCaseTest(tx, { id, runId, body: closed, by, at: clock.now() }), 'case_tests.add'))
    if (!kept) return { problem: 'gone' }
    // somebody else was faster, and theirs may be a step further already
    return kept === id ? { id, revision: 1 } : this.make(areaId, { runId, by }, signal)
  }

  private async finderOf(areaId: string, release: string): Promise<Finder> {
    return strictFinder(await this.options.policyOf(areaId, { release }), this.options.meanings)
  }

  async open(areaId: string, id: string): Promise<OpenCaseTest | null> {
    const found = await this.read(areaId, id)
    if (!found) return null
    const { row, body, pkg } = found
    if (!body || !pkg || !Object.hasOwn(pkg.workflows, body.made.shape.workflow)) return { row, open: null }
    const { made, notes, judges, right, why, asks, file } = body
    return { row, open: { shown: shownCase(pkg, made), notes, judges, right: right && plainRight(right, made), why, asks, file } }
  }

  /** Replaces something by hand, in every place where it stands. */
  async replace(areaId: string, seen: SeenCaseTest, text: string): Promise<CaseTestDone | CaseTestProblem> {
    const found = await this.draft(areaId, seen)
    if ('problem' in found) return found
    const { row, body, pkg } = found
    const replacer = replacerOf(pkg, body.made.state, await this.finderOf(areaId, row.releaseDigest))
    const { value, isThere } = replacer.byHand({ data: body.made.data, right: body.right && { text: body.right.text, with: body.right.actions.map(({ with: given = {} }) => given) } }, text)
    if (!isThere) return { problem: 'nothing_there' }
    const { data, right } = value as unknown as { data: MadeUpCase['data']; right: { text: string; with: JsonObject[] } | null }
    const changed: Body = { ...body, made: { ...body.made, data, state: replacer.state }, right: body.right && right && { ...body.right, text: right.text, actions: body.right.actions.map((one, at) => ({ ...one, with: right.with[at]! })) } }
    return this.write(areaId, row, changed, (tx, closed, at) => changeCaseTest(tx, seen, { body: closed, at }))
  }

  // --- The second look ------------------------------------------------------------------------------------------------------------------------

  /** The first person is ready: with what would have been right, it is a test, and somebody else has to look. */
  async ask(areaId: string, seen: SeenCaseTest, { right, by }: { right: Right } & Person, signal: AbortSignal): Promise<CaseTestDone | CaseTestProblem> {
    if (!this.isOn(areaId)) return { problem: 'off' }
    const found = await this.draft(areaId, seen)
    if ('problem' in found) {
      // the same request once more
      const row = 'row' in found ? found.row : null
      return row?.state === 'asked' && row.askedBy === by && row.revision === seen.revision + 1 ? { id: row.id, revision: row.revision } : { problem: found.problem }
    }
    const { row, body, pkg } = found
    const wrong = wrongIn(pkg, body, right)
    if (wrong) return wrong
    const find = await this.finderOf(areaId, row.releaseDigest)
    const typed = await whenLookedAt(async () => {
      const [made, said] = await withRight(pkg, body.made, right, find, signal)
      return { made, said, left: await leftIn(pkg, made, said, find, signal) }
    })
    if ('problem' in typed) return typed
    const { made, said, left } = typed
    if (left.length > 0) return { problem: 'still_there', texts: left }
    const written = testFile(`case-${row.id.slice(0, 8)}`, titleOf(pkg, made, said), made, said)
    if (!written.ok) return { problem: 'no_test', message: written.problem }
    if (Buffer.byteLength(written.text) > PACKAGE_LIMITS.fileBytes) return { problem: 'no_test', message: `The test has more than ${PACKAGE_LIMITS.fileBytes.toLocaleString('en')} bytes, and no file of a package may have more.` }
    const checked = await this.check(areaId, row, { file: written.text }, signal)
    if ('problem' in checked) return checked
    return this.write(areaId, row, { ...body, made, right: said, why: null, asks: checked.asks, file: written.text }, (tx, closed, at) => askForCaseTest(tx, seen, { body: closed, by, at }))
  }

  /** What the area lets leave to a system, its own words and the servers of the company count here too. That kinds of data stand in it is no matter: they are made up. */
  private async check(areaId: string, { runId, id }: Pick<CaseTestRow, 'runId' | 'id'>, value: JsonObject, signal: AbortSignal): Promise<{ asks: AskedFor[] } | CaseTestProblem> {
    const { store, content } = this.options
    const run = await store.inArea(areaId, (tx) => getRun(tx, runId), 'case_tests.run')
    if (!run) return { problem: 'gone' }
    const { found, checks = [], harms = [], refusedBy } = await content.check({ areaId, caseId: run.caseId, place: 'to_system', value, about: { run: runId, workflow: run.workflow, tool: { kind: 'action', id: `case-test:${id}` } } }, signal)
    if (refusedBy) return { problem: 'refused', by: refusedBy.name, reason: refusedBy.reason }
    const no = checks.find(({ says }) => says === 'refuse')
    if (no) return { problem: 'refused', by: no.check, reason: no.reason }
    const own = found.find(({ kind, rule }) => kind === 'own' && rule !== 'note' && rule !== 'let_through')
    if (own) return { problem: 'refused', by: own.by ?? null, reason: null }
    const harm = harms.find(({ rule }) => rule === 'refuse')
    if (harm) return { problem: 'refused', by: `harm:${harm.harm}`, reason: null }
    return { asks: [...checks.flatMap(({ says, check, reason }) => (says === 'ask' ? [{ check, reason }] : [])), ...harms.flatMap(({ rule, harm: subject }) => (rule === 'ask' ? [{ check: `harm:${subject}`, reason: null }] : []))] }
  }

  /** Somebody looked and does not agree, and says why. It is a draft again. Whoever asked can take it back without a word. */
  async giveBack(areaId: string, seen: SeenCaseTest, { why, by }: { why: string } & Person): Promise<CaseTestDone | CaseTestProblem> {
    const found = await this.read(areaId, seen.id)
    if (!found?.body) return { problem: 'gone' }
    const { row, body } = found
    if (row.state === 'draft' && row.returnedBy === by && row.revision === seen.revision + 1) return { id: row.id, revision: row.revision }
    if (row.state !== 'asked' || row.revision !== seen.revision) return { problem: 'changed' }
    if (why === '' && row.askedBy !== by) return { problem: 'not_usable', field: 'why', message: 'says what is not right yet' }
    return this.write(areaId, row, { ...body, why: why === '' ? null : why, asks: [], file: null }, (tx, closed, at) => returnCaseTest(tx, seen, { body: closed, by, at }))
  }

  /** The second yes. In the same transaction the record gets who agreed to what, word for word: nothing leaves that does not stand there. */
  async agree(areaId: string, seen: SeenCaseTest, { by }: Person, signal: AbortSignal): Promise<CaseTestDone | CaseTestProblem> {
    if (!this.isOn(areaId)) return { problem: 'off' }
    const { store, clock, record } = this.options
    const found = await this.read(areaId, seen.id)
    if (!found?.body) return { problem: 'gone' }
    const { row, body } = found
    if ((row.state === 'agreed' || row.state === 'sent') && row.agreedBy === by && row.revision === seen.revision + 1) return { id: row.id, revision: row.revision }
    if (row.state !== 'asked' || row.revision !== seen.revision || body.file === null) return { problem: 'changed' }
    if (row.askedBy === by) return { problem: 'own' }
    // the rules can have become stricter since somebody asked
    const checked = await this.check(areaId, row, { file: body.file }, signal)
    if ('problem' in checked) return checked
    const { made: { data, state }, file } = body
    const meanwhile = new Error('Somebody else was faster')
    try {
      await store.inArea(areaId, async (tx) => {
        const scope = await scopeOf(tx, row.runId)
        if (!scope) throw meanwhile
        // the run before the test, as everybody who deletes the data of a case holds them
        await record.appendIn(tx, {
          scope, eventKey: `case.given_out:${row.id}`, actor: { kind: 'person', id: by },
          event: { type: 'case.given_out', v: 1, test: row.id, askedBy: row.askedBy!, agreedBy: by, replaced: replacedIn(data, state.pieces), digest: sha256(new TextEncoder().encode(file)), file },
        })
        if (!(await agreeToCaseTest(tx, seen, { by, at: clock.now() }))) throw meanwhile
      }, 'case_tests.agree')
    } catch (error) {
      if (error === meanwhile) return { problem: 'changed' }
      throw error
    }
    return { id: row.id, revision: row.revision + 1 }
  }

  /** Deletes one that is not in Studio. When two people had agreed already, the record says that it was kept back. */
  async withdraw(areaId: string, seen: SeenCaseTest, { by }: Person): Promise<CaseTestProblem | null> {
    const { store, record } = this.options
    const actor = { kind: 'person', id: by } as const satisfies AreaActor
    const meanwhile = new Error('Somebody else was faster')
    try {
      return await store.inArea(areaId, async (tx) => {
        const row = await getCaseTest(tx, seen.id)
        // the same request once more
        if (!row) return null
        if (row.state === 'sent' || row.revision !== seen.revision) return { problem: 'changed' }
        const scope = await scopeOf(tx, row.runId)
        if (row.state === 'agreed' && scope) await record.appendIn(tx, { scope, eventKey: `case.kept_back:${row.id}`, actor, event: { type: 'case.kept_back', v: 1, test: row.id, mayHaveLeft: row.triedAt !== null } })
        if (!(await dropCaseTest(tx, seen))) throw meanwhile
        return null
      }, 'case_tests.withdraw')
    } catch (error) {
      if (error === meanwhile) return { problem: 'changed' }
      throw error
    }
  }

  // --- The way to Studio ----------------------------------------------------------------------------------------------------------------------

  /**
   * Gives Studio what two people have agreed to. `post` sends one: null when Studio has it, or why it does not take it. It rejects when nobody knows,
   * and then the test waits and goes again, with the same number. `waits`: what waits now for a reason that is new.
   */
  async sendAll(post: (one: CaseForStudio) => Promise<string | null>): Promise<{ sent: string[]; waits: Array<{ id: string; problem: string }> }> {
    const { store, clock, stops } = this.options
    const sent: string[] = []
    const waits: Array<{ id: string; problem: string }> = []
    for (const { areaId, id } of await store.asAdministrator((tx) => listCaseTestsForStudio(tx, clock.now()), 'case_tests.due')) {
      const wait = async (problem: string, { ms = LATER_MS, isAway = false } = {}): Promise<void> => {
        const isNew = await store.inArea(areaId, (tx) => noteCaseTestWaits(tx, id, { problem, nextAt: new Date(clock.now().getTime() + ms), isAway }), 'case_tests.wait')
        if (isNew) waits.push({ id, problem })
      }
      if (!this.isOn(areaId)) {
        await wait('off', { ms: MINUTE })
        continue
      }
      if (await stops.covering({ areaId })) {
        await wait('stopped', { ms: MINUTE })
        continue
      }
      const { row, body } = (await this.read(areaId, id)) ?? {}
      if (row?.state !== 'agreed' || !body?.file) continue
      if (!(await store.inArea(areaId, (tx) => noteCaseTestLeaves(tx, id, clock.now()), 'case_tests.leaves'))) continue
      let problem: string | null
      try {
        problem = await post({ id, package: row.package, version: row.version, digest: row.releaseDigest, test: body.file })
      } catch (error) {
        await wait('away', { ms: MINUTE, isAway: true })
        throw error
      }
      if (problem !== null) await wait(problem)
      else if (await store.inArea(areaId, (tx) => noteCaseTestSent(tx, id, clock.now()), 'case_tests.sent')) sent.push(id)
    }
    return { sent, waits }
  }

  // --- What lies in the database ---------------------------------------------------------------------------------------------------------------

  private async read(areaId: string, id: string): Promise<{ row: CaseTestWithBody; body: Body | null; pkg: AgentPackage | null } | null> {
    const { store, keys, releases } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const row = await getCaseTest(tx, id)
      const run = row?.body ? await getRun(tx, row.runId) : null
      return row && { row, key: run && (await readCaseKey(keys, tx, { areaId, caseId: run.caseId })) }
    }, 'case_tests.read')
    if (!found) return null
    const { row, key } = found
    const pkg = await releases.load(areaId, row.releaseDigest)
    return { row, body: await openBody(store, { areaId, runId: row.runId }, row.id, key, row.body), pkg }
  }

  /** The draft that a person has before them. */
  private async draft(areaId: string, { id, revision }: SeenCaseTest): Promise<{ row: CaseTestWithBody; body: Body; pkg: AgentPackage } | { problem: 'gone' } | { problem: 'changed'; row: CaseTestRow }> {
    const found = await this.read(areaId, id)
    if (!found?.body || !found.pkg) return { problem: 'gone' }
    const { row, body, pkg } = found
    return row.state === 'draft' && row.revision === revision ? { row, body, pkg } : { problem: 'changed', row }
  }

  /** Null: the data of the case is deleted. */
  private async close(areaId: string, { id, runId }: { id: string; runId: string }, body: Body): Promise<Uint8Array | null> {
    const { store, keys } = this.options
    const key = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      return run && readCaseKey(keys, tx, { areaId, caseId: run.caseId })
    }, 'case_tests.key')
    return key && closeBody(store, { areaId, runId }, id, key, body)
  }

  private async write(areaId: string, row: CaseTestRow, body: Body, change: (tx: AreaTx, closed: Uint8Array, at: Date) => Promise<boolean>): Promise<CaseTestDone | CaseTestProblem> {
    const { store, clock } = this.options
    const closed = await this.close(areaId, row, body)
    if (!closed) return { problem: 'gone' }
    const isDone = await store.inArea(areaId, (tx) => change(tx, closed, clock.now()), 'case_tests.write')
    return isDone ? { id: row.id, revision: row.revision + 1 } : { problem: 'changed' }
  }
}

/** What goes to Studio, and nothing else. No name of a person or of an area is in it. */
export interface CaseForStudio {
  id: string
  package: string
  version: string
  /** Of the release with which the run worked. */
  digest: string
  /** A file of `tests/`. */
  test: string
}

async function scopeOf(tx: AreaTx, runId: string) {
  const run = await getRun(tx, runId)
  const release = run && (await getRelease(tx, run.releaseId))
  return release && { areaId: tx.area, runId, caseId: run.caseId, releaseDigest: release.digest }
}

/** Who took part in the case: their names can stand in what they and the systems wrote. */
export async function peopleOf(tx: AreaTx, { runs }: SeenCase): Promise<{ people: Known[]; rolesOfStarter: string[] }> {
  const starter = runs[0].startedBy.kind === 'person' ? runs[0].startedBy.id : null
  const ids = new Set([...(starter === null ? [] : [starter]), ...runs.flatMap(({ asks }) => asks.flatMap(({ said }) => said.map(({ person }) => person)))])
  const people: Known[] = []
  for (const id of ids) {
    const person = await getPersonInArea(tx, id)
    if (person) people.push({ kind: 'name', value: person.name }, ...(person.email === null ? [] : [{ kind: 'email' as const, value: person.email }]))
  }
  return { people, rolesOfStarter: starter === null ? [] : (await rolesOf(tx, starter)).map(({ role }) => role) }
}

/** Where something could not be looked through, nothing of the case is given out. */
async function whenLookedAt<T extends object>(look: () => Promise<T>): Promise<T | { problem: 'not_looked_at' }> {
  try {
    return await look()
  } catch (error) {
    if (error instanceof NotLookedAt || error instanceof MeaningsAway) return { problem: 'not_looked_at' }
    throw error
  }
}

/**
 * What has the form of personal data and is not made up: the last look before it leaves. The made-up values are taken out before, so whatever is found
 * was there in the case. Names have no form, and were looked for where they stood.
 */
async function leftIn(pkg: AgentPackage, { data }: MadeUpCase, right: Right, find: Finder, signal: AbortSignal): Promise<string[]> {
  const texts = new PackageTexts(pkg)
  const open = mapTexts({ data, right: right.text, actions: right.actions.map(({ with: given = {} }) => given) }, (text) => partsOf(text).map((part) => (typeof part === 'string' ? part : ' … ')).join(''))
  const { values } = await find(open, signal)
  const byForm = [...values.values()].filter(({ kind, real }) => !(CONTENT_MEANINGS as readonly string[]).includes(kind) && kind !== 'birth_date' && !texts.has(real))
  return [...new Set(byForm.map(({ real }) => real))]
}

const plainRight = (right: Right, { state: { pieces } }: MadeUpCase): Right => {
  const plain = <T extends JsonObject | string>(value: T): T => mapTexts(value, (text) => partsOf(text).map((part) => (typeof part === 'string' ? part : pieces[part]!.made)).join('')) as T
  return { ...right, text: plain(right.text), actions: right.actions.map((one) => ({ ...one, ...(one.with && { with: plain(one.with) }) })) }
}

const titleOf = (pkg: AgentPackage, { shape, state: { pieces } }: MadeUpCase, { isAsItWas, text }: Right): string => {
  const plain = partsOf(text).map((part) => (typeof part === 'string' ? part : pieces[part]!.made)).join('').replace(/\s+/g, ' ').trim()
  const [sentence = ''] = /^.*?[.!?](?=\s|$)/.exec(plain) ?? [plain]
  return isAsItWas || sentence === '' ? `From a real case: ${pkg.workflows[shape.workflow]!.title}` : sentence.length <= 120 ? sentence.replace(/\.$/, '') : `${sentence.slice(0, 119).replace(/\s+\S*$/, '')}…`
}

/** Whether what a person says can be said of this case. */
function wrongIn(pkg: AgentPackage, { made: { shape }, judges }: Body, { isAsItWas, text, result, actions, unasked = [], judge }: Right): CaseTestProblem | null {
  const not = (field: Extract<CaseTestProblem, { problem: 'not_usable' }>['field'], message: string): CaseTestProblem => ({ problem: 'not_usable', field, message })
  if (text.length > LONGEST_RIGHT) return not('text', `has more than ${LONGEST_RIGHT} characters`)
  if (isAsItWas) return null
  if (text.trim() === '') return not('text', 'says what would have been right')
  const could = actionsOf(pkg, shape.workflow)
  const ends = endsOf(pkg, shape.workflow)
  if (result !== undefined && !ends.includes(result)) return not('result', 'is no end of this workflow')
  if (result === undefined && ends.length > 0) return not('result', 'says how it would have ended')
  if (actions.some(({ action }) => !could.includes(action))) return not('actions', 'names an action that this workflow cannot do')
  if (actions.some(({ at, action }) => at !== undefined && shape.expect.actions[at]?.action !== action)) return not('actions', 'names an action that this case did not do')
  if (unasked.some((at) => shape.answers[at] === undefined)) return not('unasked', 'names an answer that nobody gave in this case')
  if (judge !== undefined && !judges.some((one) => one.judge === judge)) return not('judge', 'is no judge that found something wrong in this case')
  return null
}
