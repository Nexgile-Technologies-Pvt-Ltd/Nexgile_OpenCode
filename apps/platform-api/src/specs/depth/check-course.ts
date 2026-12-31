/**
 * DPH-5: the check of depth from its first question to its last (docs/specs/checks.md#is-it-complete), on pages that somebody else reads and
 * writes (`DepthPorts`): the database, or a test.
 *
 * - One reader goes through the requirements with the project's cases, another one holds the page beside its sources, and a third one closes what
 *   they miss. Then the first looks again at what is new: at most `DEPTH_ROUNDS` times. What is open then is a question to a person.
 * - What the first says of a case at its first look is asked about once more before it counts (`depth-proof.ts`): whoever goes through sixty cases at once is
 *   too kind. Where the two differ, the writer settles it, and also where both name a criterion that has no word of what the case asks (`mayAnswer`).
 *   A later look is at a few new sentences, and nobody goes over that again.
 * - Of a page that is the agent's own words the last look is at what stands beside its sources (`depth-rests.ts`): a criterion that goes further than what
 *   it names is marked as the agent's conclusion, once its words are final.
 * - After each step the page is written and what was said of it is kept, so that a check that ends in the middle leaves a whole page, and a check
 *   that goes on elsewhere asks nothing twice.
 * - The criteria have an id of their own here: numbers move when one goes, or when a person writes into the page meanwhile. Whatever rested on
 *   words that are not there any more is looked for again.
 */
import {
  buildDepthFillPrompt, buildDepthFindPrompt, buildDepthLookPrompt, DEPTH_BATCH, parseDepthFill, parseDepthFind, parseDepthLook,
  type DepthGap, type Filled, type FirstSaid, type Look, type LookedFinding,
} from '@nexgile/spec-model/depth-check'
import { afterFill, afterLook, casesToLookAt, DEPTH_ROUNDS, endedEarly, newCourse, withFindings, type CourseOptions, type FillOf, type RequirementCourse } from '@nexgile/spec-model/depth-course'
import { depthPageParts, type DepthPageParts } from '@nexgile/spec-model/depth-page'
import { buildDepthProofPrompt, DEPTH_PROOF_BATCH, isWorthProof, parseDepthProof, type DepthClaim, type DepthProof } from '@nexgile/spec-model/depth-proof'
import { buildDepthRestsPrompt, DEPTH_RESTS_BATCH, parseDepthRests, type RestingCriterion } from '@nexgile/spec-model/depth-rests'
import { isSameQuestion, placesOf, wordsIn, type AskedCase, type DepthPage, type ShownPerson, type ShownSource } from '@nexgile/spec-model/depth-shown'
import { buildDepthComparePrompt, buildDepthPlacePrompt, buildDepthReadPrompt, buildDepthSharePrompt, DEPTH_READS_MAX, notesTogether, parseDepthPlace, parseDepthRead, parseDepthShare, partsToRead, type SourceNote } from '@nexgile/spec-model/depth-sources'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { caseApplies, mayAnswer } from '@nexgile/spec-model/requirement-cases'
import { titleKeyOf } from '@nexgile/spec-model/written-pieces'
import { TurnNotAnswered, type TurnProblem } from '../agent-jobs/turns.ts'
import { requirementSha } from '../requirement-cases/rows.ts'

/** Pages that are gone through beside each other: of a check that ends early the first ones are whole, and not all of them half. */
const PAGES_AT_ONCE = 3
/** Requirements whose gaps one answer closes. */
const FILL_BATCH = 4

/** A page as it reads now, with what the agent wrote and nobody decided yet. */
export interface PageNow {
  key: string
  title: string
  kind: string
  markdown: string
  /** Its criteria are the agent's own words until a person takes them over: a wrong one is written anew. Else that is offered to a person. */
  mayChange: boolean
  /** Questions that people asked about it and that are open. */
  questions: readonly string[]
  /** Those of them that an earlier check asked: asked again, such a one keeps its comment and gets its answers anew. */
  ours?: ReadonlySet<string>
  /** The requirements that are looked at (`lookKey`); null: all of them. */
  toLook: ReadonlySet<string> | null
  /** The cases that a person said are not needed, by the requirement (`lookKey`): nobody is asked about them again. */
  settled: ReadonlyMap<string, ReadonlySet<string>>
  /** The words of the sources that a criterion names, by its anchor: only of a criterion beside which a conclusion can be kept and none stands. */
  rests?: ReadonlyMap<string, readonly string[]>
}

/** By its title, since the check itself changes its other words, and numbers move. */
export const lookKey = (r: { title: string; anchor: string }): string => titleKeyOf(r.title) || r.anchor

/** Where words stand: a criterion of the page by its anchor, `source:handbook.md`, or `question`. */
export type StoredCourse = RequirementCourse

export interface KeptRequirement {
  anchor: string
  title: string
  textSha: string
  course: StoredCourse
  isDone: boolean
}

export interface NewCriterion {
  text: string
  /** The words that it rests on: of a source (`S2`), or null when it follows from the page itself. */
  source: { key: string; words: string } | null
  /** The words of the page that it follows from, where no source says it. */
  follows?: string
  /** The cases that it was written for. */
  cases: string[]
}

export interface RequirementEdit {
  requirement: { anchor: string; title: string }
  add: NewCriterion[]
  /** By the anchor of the criterion; null takes it out. Only where `mayChange`. */
  change: Map<string, string | null>
}

/** A criterion that says more than its sources: its words, and what the agent added. */
export interface Concluded {
  anchor: string
  text: string
  reason: string
}

export interface DepthPorts {
  /** Rejects with `TurnNotAnswered`, or with whatever ends the check here. */
  ask(prompt: string): Promise<string>
  /** Writes into a page. How it reads then, or null when it is gone. */
  write(page: string, edits: readonly RequirementEdit[]): Promise<PageNow | null>
  keep(page: string, requirements: readonly KeptRequirement[]): Promise<void>
  /** Marks criteria as the agent's conclusion, beside the source that each of them names. */
  conclude(page: string, criteria: readonly Concluded[]): Promise<void>
  /** What another check finds that reads the same sources at this moment. Null: nobody does, and this one is to read them. */
  othersNotes(): Promise<readonly SourceNote[] | null>
  /** Null: nobody answered, and somebody else may read them. Not `isWhole`: an answer was left out, so they hold for the checks of this run alone. */
  keepNotes(notes: readonly SourceNote[] | null, isWhole: boolean): Promise<void>
  /** The notes as the checks of the run share them. `of` null: nobody said it yet, and this one is to say it. Null: there is nowhere to share them. */
  sharedNotes(): Promise<(Pick<SharedNotes, 'notes'> & { of: SharedNotes['of'] | null }) | null>
  /** Null: there was no answer, and the next check says it. */
  shareNotes(of: SharedNotes['of'] | null): Promise<void>
}

export interface SharedNotes {
  notes: readonly SourceNote[]
  /** By the number of the note the id of the feature whose page settles it. Null: another note says it, or it belongs to no page. */
  of: ReadonlyArray<string | null>
}

export interface DepthWork {
  pages: readonly PageNow[]
  sources: readonly ShownSource[]
  /** Those that are read by themselves, for what they leave open: the project's files, when all of them are here. */
  files: readonly ShownSource[]
  sourcesLeftOut: number
  /** The other pages of the product that a page of `of` is held against. Their keys go on behind those of the sources. */
  beside?: ReadonlyArray<ShownSource & { of: ReadonlySet<string> }>
  people: readonly ShownPerson[]
  cases: readonly AskedCase[]
  /** The language of the project's documents, by its English name. */
  language: string
  /** The titles of the project's other pages. */
  otherPages: readonly string[]
  /** What was said of a requirement with these words already, by this check or an earlier one. */
  known(page: PageNow, textSha: string): StoredCourse | null
  /** What an earlier reading of the same sources found. */
  notes: readonly SourceNote[] | null
  /** Of a run that writes a whole product: the features whose pages it writes, those of this check, and all that its tree has, with what a person left out. */
  tree?: { features: ReadonlyArray<{ id: string; title: string; sentence: string | null }>; own: ReadonlySet<string>; all: ReadonlySet<string> } | null
}

export type DepthEnd = { reason: TurnProblem | null }

interface Criterion {
  id: string
  anchor: string
  text: string
}

interface AtWork {
  anchor: string
  title: string
  story: string
  criteria: Criterion[]
  /** Null: it is not looked at, and only shown. */
  course: RequirementCourse | null
}

const inBatches = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))
const SOURCE = 'source:'
const QUESTION = 'question'
/** Before the anchor of a requirement, where a finding is about all of it. */
const REQUIREMENT = '@'

const allOf = ({ sources, beside = [] }: Pick<DepthWork, 'sources' | 'beside'>): readonly ShownSource[] => [...sources, ...beside]

/** An answer with more pages than this wrote the product; one with fewer wrote a part of it. */
const PAGES_OF_A_PART = 2
const isPartOfProduct = (work: Pick<DepthWork, 'tree' | 'pages'>): boolean => !work.tree && work.pages.length <= PAGES_OF_A_PART

/** What the notes are read for: with a large handbook and one changed requirement, reading it all would cost more than the page did. */
const readsAllSources = (parts: number, requirements: number): boolean => parts <= Math.min(DEPTH_READS_MAX, 10 + 10 * requirements)

export async function checkDepth(work: DepthWork, ports: DepthPorts): Promise<DepthEnd> {
  let early: TurnProblem | null = null
  let last: TurnProblem | null = null
  let isAnswered = false
  const ask = async (prompt: string): Promise<string | null> => {
    if (early) return null
    try {
      const reply = await ports.ask(prompt)
      isAnswered = true
      return reply
    } catch (err) {
      if (!(err instanceof TurnNotAnswered)) throw err
      last = err.problem
      // the next question would end the same way: each one has all the time that the check has left. An answer that failed says nothing of the next
      if (err.problem !== 'turn_failed') early ??= err.problem
      return null
    }
  }
  const pages = work.pages.map((page, i) => new Page(work, page, i))
  const isLooking = pages.filter((p) => p.step() !== 'done')
  // also what is known already, and what a check that ends in the middle did not come to
  await Promise.all(pages.map((p) => p.keep(ports)))
  const placed = isLooking.some((p) => p.isNew()) ? placedNotes(work, pages, ask, ports) : Promise.resolve([])
  // nobody waits for it when a page fails first
  placed.catch(() => {})
  const line = [...isLooking]
  await Promise.all(
    Array.from({ length: Math.min(PAGES_AT_ONCE, line.length) }, async () => {
      for (let page = line.shift(); page; page = line.shift()) await page.goThrough({ ask, ports, placed, isOver: () => early !== null })
    }),
  )
  await placed
  return { reason: early ?? (isAnswered ? null : last) }
}

/** What the sources leave open, each at the requirement that has to settle it. */
async function placedNotes(work: DepthWork, pages: readonly Page[], ask: (prompt: string) => Promise<string | null>, ports: DepthPorts): Promise<Array<{ page: number; requirement: string; note: SourceNote }>> {
  const { files: sources, language } = work
  if (sources.length === 0) return []
  let notes = work.notes
  if (!notes) {
    if (!readsAllSources(partsToRead(sources).length, pages.reduce((n, p) => n + p.atWork().length, 0))) return []
    notes = await ports.othersNotes()
  }
  if (!notes) {
    const parts = [null, ...partsToRead(sources).slice(0, DEPTH_READS_MAX)]
    const readPart = async (part: (typeof parts)[number]) => {
      const reply = await ask(part ? buildDepthReadPrompt({ sources, part, language }) : buildDepthComparePrompt({ sources, language }))
      return reply === null ? null : parseDepthRead(reply, { sources, part })
    }
    const read = await Promise.all(parts.map(readPart))
    // a second question costs less than notes with a hole: those are read again by every other check, and are on no page or on several
    await Promise.all(read.map(async (r, i) => { if (r === null) read[i] = await readPart(parts[i]!) }))
    notes = notesTogether(read.filter((r) => r !== null))
    await ports.keepNotes(read.some((r) => r !== null) ? notes : null, read.every((r) => r !== null))
  }
  if (work.tree) notes = await ownNotes(work.tree, notes, ask, ports)
  if (notes.length === 0) return []
  const placeable = notes
  const shown = pages.map((p, i) => ({ key: `P${i + 1}`, title: p.now.title, requirements: p.requirements.map((r, j) => ({ key: `P${i + 1}.R${j + 1}`, title: r.title || r.anchor })), leavesOut: p.leavesOut }))
  const others = work.tree ? [] : work.otherPages.slice(0, 100).map((title, i) => ({ key: `P${pages.length + i + 1}`, title, requirements: [] }))
  // somebody who asked for one page is not asked about the whole product
  const placing = { notes: placeable, pages: [...shown, ...others], isPart: isPartOfProduct(work) }
  const reply = await ask(buildDepthPlacePrompt(placing))
  const at = reply === null ? null : parseDepthPlace(reply, placing)
  return [...(at ?? [])].flatMap(([n, key]) => {
    const [, page, requirement] = /^P(\d+)\.R(\d+)$/.exec(key) ?? []
    const anchor = pages[Number(page) - 1]?.requirements[Number(requirement) - 1]?.anchor
    return anchor === undefined ? [] : [{ page: Number(page) - 1, requirement: anchor, note: placeable[n]! }]
  })
}

/**
 * WHL-7: of all notes those that the pages of this check settle. The pages of a product are written and checked by several agents at the same time, and
 * each would take every note for its own: so the first check gives each note to one page of the tree, and the others keep to that.
 */
async function ownNotes({ features, own, all }: NonNullable<DepthWork['tree']>, notes: readonly SourceNote[], ask: (prompt: string) => Promise<string | null>, ports: DepthPorts): Promise<SourceNote[]> {
  const shared = await ports.sharedNotes()
  if (!shared) return [...notes]
  let { of } = shared
  if (!of) {
    const asked = { notes: shared.notes, features: features.map(({ title, sentence }, i) => ({ key: `F${i + 1}`, title, sentence })) }
    const reply = asked.notes.length === 0 ? null : await ask(buildDepthSharePrompt(asked))
    const at = reply === null ? null : parseDepthShare(reply, asked)
    // what the answer left out is settled here: nothing may be lost
    const [here] = own
    of = at && asked.notes.map((_, n) => { const key = at.get(n); return key === undefined ? here! : key && features[Number(key.slice(1)) - 1]!.id })
    await ports.shareNotes(of)
  }
  if (!of) return [...shared.notes]
  // a feature that a person put together with another is gone from the tree, and its notes have to come up somewhere
  return shared.notes.filter((_, n) => { const id = of[n] ?? null; return id !== null && (own.has(id) || !all.has(id)) })
}

interface Going {
  ask(prompt: string): Promise<string | null>
  ports: DepthPorts
  placed: Promise<Array<{ page: number; requirement: string; note: SourceNote }>>
  isOver(): boolean
}

class Page {
  requirements: AtWork[] = []
  private rest = ''
  private questions: string[] = []
  /** What the page says that is not part of it. */
  leavesOut: readonly string[] = []
  private ids = 0
  private fills = 0
  /** Whether a requirement of it was never looked at: only then the page is held beside its sources. */
  private hasNew = false

  constructor(
    private readonly work: DepthWork,
    public now: PageNow,
    private readonly index: number,
  ) {
    this.read(now, depthPageParts(now.markdown, now.kind))
  }

  atWork = (): AtWork[] => this.requirements.filter((r) => r.course !== null)
  isNew = (): boolean => this.hasNew
  step(): 'look' | 'fill' | 'done' {
    const steps = new Set(this.atWork().map((r) => r.course!.step))
    return steps.has('look') ? 'look' : steps.has('fill') ? 'fill' : 'done'
  }

  /** Takes the page as it reads now, and keeps what is known of the words that are still there. */
  private read(now: PageNow, parts: DepthPageParts) {
    this.now = now
    this.rest = parts.rest
    this.questions = []
    for (const q of [...now.questions, ...parts.questions]) if (!this.questions.some((o) => isSameQuestion(o, q))) this.questions.push(q)
    this.leavesOut = parts.leavesOut
    const before = [...this.requirements]
    const take = (match: (r: AtWork) => boolean) => {
      const at = before.findIndex(match)
      return at < 0 ? undefined : before.splice(at, 1)[0]
    }
    const known = new Map<AtWork, StoredCourse>()
    this.requirements = parts.requirements.map((r) => {
      const was = take((b) => b.anchor === r.anchor && b.title === r.title) ?? take((b) => b.title === r.title)
      const left = [...(was?.criteria ?? [])]
      const criteria = r.criteria.map((c) => {
        const at = left.findIndex((l) => ruleKey(l.text) === ruleKey(c.text))
        return { id: at < 0 ? `c${this.ids++}` : left.splice(at, 1)[0]!.id, anchor: c.anchor, text: c.text }
      })
      const textSha = requirementSha(r)
      const isLooked = was ? was.course !== null : now.toLook === null || now.toLook.has(lookKey(r))
      const one: AtWork = { anchor: r.anchor, title: r.title, story: r.story, criteria, course: !isLooked ? null : (was?.course ?? newCourse(this.casesOf(r))) }
      if (was || !isLooked) return one
      const said = this.work.known(now, textSha)
      if (said) known.set(one, said)
      if (!said || said.step !== 'done') this.hasNew = true
      return one
    })
    for (const [r, course] of known) r.course = this.goneOnWith(r, course)
    this.lookAgain()
  }

  /** The cases that a requirement goes through. */
  private casesOf(r: { title: string; anchor: string }): string[] {
    const settled = this.now.settled.get(lookKey(r))
    return this.work.cases.flatMap((c) => (settled?.has(c.id) ? [] : [c.id]))
  }

  private get criteria(): Criterion[] {
    return this.requirements.flatMap((r) => r.criteria)
  }

  /**
   * A course as it was kept. It names criteria by their anchors, and here they have ids: the words decide where they stand now. What a check that
   * ended early left out, and a case that the project's list has only now, is looked for.
   */
  private goneOnWith(own: AtWork, course: StoredCourse): RequirementCourse {
    const all = [...own.criteria, ...this.criteria.filter((c) => !own.criteria.includes(c))]
    const find = (where: string, words: string): string => {
      if (where === QUESTION) return where
      if (where.startsWith(SOURCE)) return allOf(this.work).find((s) => s.name === where.slice(SOURCE.length))?.key ?? where
      if (this.requirements.some((r) => r.anchor === where)) return `${REQUIREMENT}${where}`
      return [...all.filter((c) => c.anchor === where), ...all].find((c) => words !== '' && wordsIn(c.text, words) !== null)?.id ?? where
    }
    const { cases: kept, ...rest } = mapPlaces(course, find)
    const settled = this.now.settled.get(lookKey(own))
    const cases = settled ? Object.fromEntries(Object.entries(kept).filter(([id]) => !settled.has(id))) : kept
    if (course.step !== 'done') return { ...rest, cases }
    const fresh = newCourse(this.casesOf(own)).cases
    const now = Object.fromEntries(Object.entries(fresh).map(([id, one]) => [id, !cases[id] ? one : cases[id].is === 'not_looked' ? { ...cases[id], is: 'look' as const } : cases[id]]))
    const left = new Set(Object.values(now).map((c) => c.is))
    const step = left.has('look') ? 'look' : left.has('gap') ? 'fill' : 'done'
    return { ...rest, cases: now, step, tries: 0, rounds: step === 'done' ? rest.rounds : Math.min(rest.rounds, 1) }
  }

  private toKept(course: RequirementCourse): StoredCourse {
    const anchors = new Map(this.criteria.map((c) => [c.id, c.anchor]))
    const sources = new Map(allOf(this.work).map((s) => [s.key, `${SOURCE}${s.name}`]))
    return mapPlaces(course, (where) => anchors.get(where) ?? sources.get(where) ?? (/^Q\d+$/.test(where) ? QUESTION : where.startsWith(REQUIREMENT) ? where.slice(REQUIREMENT.length) : where))
  }

  /** What rested on words that are gone is looked for again, while there is a round left. */
  private lookAgain() {
    const there = new Set(this.criteria.map((c) => c.id))
    for (const r of this.requirements) {
      if (!r.course) continue
      const lost = Object.entries(r.course.cases).filter(([, c]) => c.is === 'answered' && c.at && !there.has(c.at.where) && !/^Q\d+$/.test(c.at.where) && c.at.where !== QUESTION)
      if (lost.length === 0) continue
      const isLate = r.course.rounds >= DEPTH_ROUNDS
      const cases = { ...r.course.cases, ...Object.fromEntries(lost.map(([id, c]) => [id, { ...c, is: isLate ? ('not_looked' as const) : ('look' as const), at: null }])) }
      r.course = { ...r.course, cases, step: isLate ? r.course.step : 'look' }
    }
  }

  keep = (ports: DepthPorts) =>
    ports.keep(
      this.now.key,
      this.atWork().map((r) => ({ anchor: r.anchor, title: r.title, textSha: requirementSha(r), course: this.toKept(r.course!), isDone: r.course!.step === 'done' })),
    )

  private options = (r: AtWork): CourseOptions => {
    const words = { title: r.title, story: r.story, criteria: r.criteria.map((c) => c.text) }
    return { askOf: (id) => this.work.cases.find((c) => c.id === id)?.question ?? id, isLikely: (id) => caseApplies(id, words) }
  }

  /** The page as the agents read it, with the keys that they name its criteria by. */
  private shown() {
    const keyOf = new Map<string, string>()
    const idOf = new Map<string, string>()
    const requirements = this.requirements.map((r, i) => ({
      key: `R${i + 1}`,
      title: r.title || r.anchor,
      story: r.story,
      // people see the numbers of the page; "3" alone is no name of a requirement
      ...(/\p{L}.*\d/u.test(r.anchor) && r.anchor !== r.title ? { name: r.anchor } : {}),
      criteria: r.criteria.map((c, j) => {
        const key = `R${i + 1}.${j + 1}`
        keyOf.set(c.id, key)
        idOf.set(key, c.id)
        return { key, text: c.text, ...(/\d$/.test(c.anchor) ? { name: c.anchor } : {}) }
      }),
    }))
    this.requirements.forEach((r, i) => {
      keyOf.set(`${REQUIREMENT}${r.anchor}`, `R${i + 1}`)
      idOf.set(`R${i + 1}`, `${REQUIREMENT}${r.anchor}`)
    })
    const { sourcesLeftOut, otherPages, beside = [] } = this.work
    const sources = [...this.work.sources, ...beside.filter((s) => s.of.has(this.now.key))]
    const page: DepthPage = { title: this.now.title, rest: this.rest, questions: this.questions.map((text, i) => ({ key: `Q${i + 1}`, text, ...(this.now.ours?.has(text) ? { isOurs: true } : {}) })), sources, sourcesLeftOut, otherPages, requirements }
    return { page, key: (id: string) => keyOf.get(id) ?? id, id: (key: string) => idOf.get(key) ?? key, of: (r: AtWork) => `R${this.requirements.indexOf(r) + 1}` }
  }

  async goThrough({ ask, ports, placed, isOver }: Going): Promise<void> {
    let finding = this.hasNew ? this.find(ask, placed) : null
    finding?.catch(() => {})
    const fresh = new Set(this.atWork().flatMap((r) => (r.course!.step === 'done' ? [] : [lookKey(r)])))
    for (let step = this.step(); step !== 'done'; step = this.step()) {
      if (isOver()) for (const r of this.atWork()) r.course = r.course!.step === 'done' ? r.course : endedEarly(r.course!)
      else if (step === 'look') {
        await this.look(ask)
        if (isOver()) continue
        if (finding) {
          const found = await finding
          finding = null
          for (const [anchor, some] of found) for (const r of this.atWork()) if (r.anchor === anchor) r.course = withFindings(r.course!, some)
        }
      } else if (!(await this.fill(ask, ports))) return
      if (this.step() === 'done') await this.conclude(ask, ports, fresh)
      await this.keep(ports)
    }
  }

  private async look(ask: Going['ask']): Promise<void> {
    const shown = this.shown()
    const { cases, language } = this.work
    const todo = this.atWork().filter((r) => r.course!.step === 'look')
    const answers = await Promise.all(
      inBatches(todo, DEPTH_BATCH).map(async (some) => {
        const look = some.map((r) => ({
          requirement: shown.of(r),
          cases: casesToLookAt(r.course!),
          likely: cases.map((c) => c.id).filter(this.options(r).isLikely),
          said: Object.entries(r.course!.cases).flatMap(([caseId, c]) => (c.is === 'look' && c.said ? [{ caseId, why: c.said }] : [])),
        }))
        const reply = await ask(buildDepthLookPrompt({ page: shown.page, look, cases, language }))
        const said = reply === null ? null : parseDepthLook(reply, { page: shown.page, look })
        return some.map((r, i) => [r, said?.get(look[i]!.requirement) ?? null] as const)
      }),
    )
    const looks = answers.flat()
    await this.prove(ask, shown, looks)
    for (const [r, look] of looks) {
      const byId: Look | null = look && new Map([...look].map(([c, l]) => [c, 'where' in l ? { ...l, where: shown.id(l.where) } : 'first' in l ? { ...l, first: firstAt(l.first, shown.id) } : l]))
      r.course = afterLook(r.course!, byId, this.options(r))
    }
  }

  /**
   * What a reader says at the first look is asked about once more, for the whole page together: it stands in the question once. What does not hold is a
   * gap, and so is an answer whose criterion says nothing of the case: "shows the price before the member confirms" names no field and no button, and both
   * readers take it for one (of 57 such answers of a real model a third reader found 17 right). Of a case that the words of the requirement do not bring up
   * nobody asks again.
   */
  private async prove(ask: Going['ask'], shown: ReturnType<Page['shown']>, looks: ReadonlyArray<readonly [AtWork, Look | null]>): Promise<void> {
    const claims: Array<DepthClaim & { look: Look; first: FirstSaid }> = []
    for (const [r, look] of looks) {
      if (r.course!.rounds > 0) continue
      const { isLikely } = this.options(r)
      for (const [caseId, c] of look ?? []) {
        if ((c.is !== 'answered' && c.is !== 'not_needed') || !isLikely(caseId) || !isWorthProof(caseId, c.is)) continue
        const first: FirstSaid = c.is === 'not_needed' ? { is: c.is, why: c.why } : { is: 'answered', at: { where: c.where, words: c.words } }
        const says = first.is === 'answered' ? first.at : { where: '', words: first.why }
        claims.push({ key: `C${claims.length + 1}`, requirement: shown.of(r), caseId, is: c.is, ...says, look: look!, first })
      }
    }
    const { refused, held } = await this.proof(ask, shown, claims)
    for (const { key, caseId, look, first } of claims) {
      if (refused.has(key)) look.set(caseId, { is: 'missing', source: null, why: refused.get(key)!, first })
      else if (first.is === 'not_needed') {
        if (held.has(key)) look.set(caseId, { ...first, isProven: true })
      } else if (!this.mayAnswer(caseId, first.at.where, shown.page)) look.set(caseId, { is: 'missing', source: null, why: '', first })
    }
  }

  private mayAnswer(caseId: string, where: string, page: DepthPage): boolean {
    if (this.work.cases.find((c) => c.id === caseId)?.isReworded) return true
    const criterion = page.requirements.flatMap((r) => r.criteria).find((c) => c.key === where)
    return !criterion || mayAnswer(caseId, criterion.text)
  }

  /** The claims that do not hold, with what they leave open, and those that hold. */
  private async proof(ask: Going['ask'], shown: ReturnType<Page['shown']>, claims: readonly DepthClaim[]): Promise<DepthProof> {
    const proofs = await Promise.all(
      inBatches(claims, DEPTH_PROOF_BATCH).map(async (some) => {
        const reply = await ask(buildDepthProofPrompt({ page: shown.page, claims: some, cases: this.work.cases, language: this.work.language }))
        return reply === null ? null : parseDepthProof(reply, { page: shown.page, claims: some })
      }),
    )
    return { refused: new Map(proofs.flatMap((p) => [...(p?.refused ?? [])])), held: new Set(proofs.flatMap((p) => [...(p?.held ?? [])])) }
  }

  /** What does not fit between the page and its sources, by the requirement's anchor. */
  private async find(ask: Going['ask'], placed: Going['placed']): Promise<Map<string, LookedFinding[]>> {
    const shown = this.shown()
    const anchors = this.requirements.map((r) => r.anchor)
    const [notes, reply] = await Promise.all([placed, ask(buildDepthFindPrompt({ page: shown.page, language: this.work.language }))])
    const said = reply === null ? null : parseDepthFind(reply, { page: shown.page })
    const found = new Map<string, LookedFinding[]>()
    for (const { page, requirement, note } of notes) if (page === this.index) found.set(requirement, [...(found.get(requirement) ?? []), note])
    for (const [key, some] of said ?? []) {
      const anchor = anchors[Number(key.slice(1)) - 1]!
      found.set(anchor, [...(found.get(anchor) ?? []), ...some.map((f) => ({ ...f, where: shown.id(f.where), other: f.other && { ...f.other, where: shown.id(f.other.where) } }))])
    }
    return found
  }

  /** Has the gaps closed, and writes what is new. False when the page is gone. */
  private async fill(ask: Going['ask'], ports: DepthPorts): Promise<boolean> {
    const shown = this.shown()
    const { cases, people, language } = this.work
    const edits = new Map<AtWork, { add: NewCriterion[] }>()
    const changed = new Map<string, string | null>()
    await Promise.all(
      inBatches(this.atWork().filter((r) => r.course!.step === 'fill'), FILL_BATCH).map(async (some) => {
        const prefix = `${++this.fills}.`
        const gaps: DepthGap[] = []
        const of = new Map<string, { r: AtWork; caseId?: string; finding?: number }>()
        const add = (at: { r: AtWork; caseId?: string; finding?: number }, what: DepthGap['what']) => {
          const key = `G${gaps.length + 1}`
          of.set(key, at)
          gaps.push({ key, requirement: shown.of(at.r), what })
        }
        for (const r of some) {
          for (const [caseId, c] of Object.entries(r.course!.cases)) if (c.is === 'gap') add({ r, caseId }, { caseId, source: c.source, why: c.why, wrote: c.wrote, said: c.said, doubt: c.doubt, first: firstAt(c.first, shown.key) })
          r.course!.findings.forEach((f, finding) => {
            if (f.is === 'gap') add({ r, finding }, { kind: f.kind, where: shown.key(f.where), words: f.words, other: f.other && { ...f.other, where: shown.key(f.other.where) }, why: f.why })
          })
        }
        const reply = await ask(buildDepthFillPrompt({ page: shown.page, gaps, cases, people, language, isPart: isPartOfProduct(this.work) }))
        let said = reply === null ? null : parseDepthFill(reply, { page: shown.page, gaps, people })
        // one question for several gaps has to ask each of them, or whoever answers it is never asked the others
        const shared = (said ?? []).flatMap(({ gap, with: also, filled }): DepthClaim[] => {
          const { r, caseId } = of.get(gap)!
          return also !== null && filled.do === 'question' && caseId !== undefined ? [{ key: gap, requirement: shown.of(r), caseId, is: 'asked', where: '', words: filled.question.question }] : []
        })
        const { refused } = await this.proof(ask, shown, shared)
        if (refused.size > 0) said = said!.filter((s) => !refused.has(s.gap))
        for (const r of some) {
          const byCase = new Map<string, FillOf>()
          const byFinding = new Map<number, FillOf>()
          for (const { gap, with: also, filled } of said ?? []) {
            const at = of.get(gap)!
            if (at.r !== r) continue
            const mine: FillOf = this.askedBefore(filled) ?? { key: prefix + (also ?? gap), filled: 'where' in filled ? { ...filled, where: shown.id(filled.where) } : filled }
            if (at.caseId !== undefined) byCase.set(at.caseId, mine)
            else byFinding.set(at.finding!, mine)
            if (also !== null || mine.filled.do === 'question') continue
            if (mine.filled.do === 'criteria') {
              const own = edits.get(r) ?? { add: [] }
              edits.set(r, own)
              const others = (said ?? []).flatMap((s) => (s.with === gap ? (of.get(s.gap)!.caseId ?? []) : []))
              for (const c of mine.filled.criteria) own.add.push({ text: c.text, ...(/^S\d+$/.test(c.from.where) ? { source: { key: c.from.where, words: c.from.words } } : { source: null, follows: c.from.words }), cases: [...(at.caseId === undefined ? [] : [at.caseId]), ...others] })
            } else if (this.now.mayChange && (mine.filled.do === 'change' || mine.filled.do === 'remove')) changed.set(mine.filled.where, mine.filled.do === 'change' ? mine.filled.text : null)
          }
          r.course = afterFill(r.course!, byCase.size + byFinding.size > 0 ? { cases: byCase, findings: byFinding } : null, { ...this.options(r), mayChange: () => this.now.mayChange })
        }
      }),
    )
    return edits.size + changed.size === 0 || this.write(ports, edits, changed)
  }

  /** Of the requirements that were gone through now (`fresh`), what the writer put beside a source and no source says. */
  private async conclude(ask: Going['ask'], ports: DepthPorts, fresh: ReadonlySet<string>): Promise<void> {
    const { rests } = this.now
    if (!rests || rests.size === 0) return
    const shown = this.shown()
    const sources = placesOf(shown.page)
    const byKey = new Map(this.atWork().filter((r) => fresh.has(lookKey(r))).flatMap((r) => r.criteria.map((c) => [shown.key(c.id), c])))
    // of words that the agents are not shown nobody can say what they leave open
    const criteria = [...byKey].flatMap(([key, c]): RestingCriterion[] => {
      const on = (rests.get(c.anchor) ?? []).filter((words) => sources.find('sources', '', words) !== null)
      return on.length > 0 ? [{ key, on }] : []
    })
    const answers = await Promise.all(
      inBatches(criteria, DEPTH_RESTS_BATCH).map(async (some) => {
        const reply = await ask(buildDepthRestsPrompt({ page: shown.page, criteria: some, language: this.work.language }))
        return reply === null ? null : parseDepthRests(reply, { page: shown.page, criteria: some })
      }),
    )
    const further = answers.flatMap((a) => [...(a ?? [])]).map(([key, reason]): Concluded => ({ anchor: byKey.get(key)!.anchor, text: byKey.get(key)!.text, reason }))
    if (further.length > 0) await ports.conclude(this.now.key, further)
  }

  /** Several writers close the gaps of one page at the same time: what one of them has asked in the same words is that question, and is asked once. */
  private askedBefore(filled: Filled): FillOf | null {
    if (filled.do !== 'question') return null
    const all = this.atWork().flatMap((r) => [...Object.values(r.course!.cases), ...r.course!.findings].flatMap((x) => (x.is === 'question' && x.question ? [x.question] : [])))
    const there = all.find((q) => q.reasons === null && isSameQuestion(q.question, filled.question.question))
    return there ? { key: there.key, filled: { do: 'question', question: there } } : null
  }

  private async write(ports: DepthPorts, edits: ReadonlyMap<AtWork, { add: NewCriterion[] }>, changed: ReadonlyMap<string, string | null>): Promise<boolean> {
    const asked: RequirementEdit[] = []
    for (const r of this.requirements) {
      const add = edits.get(r)?.add ?? []
      const change = new Map(r.criteria.flatMap((c) => (changed.has(c.id) ? [[c.anchor, changed.get(c.id)!] as const] : [])))
      if (add.length + change.size === 0) continue
      asked.push({ requirement: { anchor: r.anchor, title: r.title }, add, change })
      // as it should read afterwards, so that the ids find their words
      r.criteria = [...r.criteria.flatMap((c) => (changed.has(c.id) ? (changed.get(c.id) === null ? [] : [{ ...c, text: changed.get(c.id)! }]) : [c])), ...add.map((c) => ({ id: `c${this.ids++}`, anchor: '', text: c.text }))]
    }
    const now = await ports.write(this.now.key, asked)
    if (!now) return false
    this.read(now, depthPageParts(now.markdown, now.kind))
    return true
  }
}

/** A course with every place of it named another way. */
/** What a reader said first, with its criterion named in another way. */
const firstAt = <T extends FirstSaid | null | undefined>(first: T, name: (where: string, words: string) => string): T => (first?.is === 'answered' ? { ...first, at: { ...first.at, where: name(first.at.where, first.at.words) } } : first)

function mapPlaces(course: RequirementCourse, name: (where: string, words: string) => string): RequirementCourse {
  const at = <T extends { where: string; words: string } | null>(place: T): T => (place ? { ...place, where: name(place.where, place.words) } : place)
  return {
    ...course,
    cases: Object.fromEntries(Object.entries(course.cases).map(([id, c]) => [id, { ...c, at: at(c.at), source: at(c.source), ...(c.claim ? { claim: at(c.claim) } : {}), ...(c.first ? { first: firstAt(c.first, name) } : {}) }])),
    findings: course.findings.map((f) => ({ ...at(f), other: at(f.other), offer: f.offer && { ...f.offer, where: name(f.offer.where, f.words) } })),
  }
}
