/**
 * The known questions of a base, for people and for programs with a key (KBS-5, docs/agents/knowledge-bases.md): what people ask, and which part of
 * which document is the right one for it. Whoever changes the documents looks after them.
 *
 * - One question is in a base once. Whoever marks a second part for the same words adds it to the same question.
 * - The text of a part is taken from the base and never from whoever marks it.
 * - A question that a model has drafted counts for nothing until a person has said that it is good.
 */
import { searchWords } from '@nexgile/agent-spec/documents'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addKnownQuestion, type AreaTx, type BaseDocumentRow, type BaseRow, beginDrafting, countKnownQuestions, documentCalled, type DraftingRow, endDrafting, findKnownQuestion, getBaseDocument, getDrafting, getKnownQuestion, type KnownQuestionRow, listKnownQuestions, type Mark, questionCounts, type QuestionCounts, type QuestionFilter, type QuestionFrom,
  readDocumentParts, readersOf, removeKnownQuestions, setKnownQuestion, setMarks, type Store,
} from '../store/index.ts'
import type { OutsideOfBases } from '../search/index.ts'
import { baseFor, type BaseRefusal, BaseRefused, editionFor, standsOutside } from './allowed.ts'
import { isSameText } from './known.ts'
import { actorOf, madeByOf } from './of-version.ts'
import { type Asker, mayRead, readerOf } from './rights.ts'

/** Known ones and drafts together. */
export const MOST_QUESTIONS = 1_000
/** As long as a question of a search can be. */
export const LONGEST_QUESTION = 1_000
/** Drafts of one wish. */
export const MOST_DRAFTED = 100
const MOST_MARKS = 50

/** What the record says was done with the questions. */
type Done = 'marked' | 'added' | 'changed' | 'approved' | 'removed' | 'imported'

export interface MarkView extends Omit<Mark, 'passage'> {
  /** Null: any part of the document, or this one may not read the text: `isHidden` says it. */
  passage: string | null
  isHidden: boolean
}
export interface QuestionView extends Omit<KnownQuestionRow, 'marks' | 'draft'> {
  marks: MarkView[]
}

/** A part that somebody has in front of them. */
export interface PartSeen {
  document: string
  version: number
  /** Of the document in this version, from 1. */
  part: number
}

/** Where the answer stands: anywhere in this document, or in the part with this text. */
export interface RightPlace {
  document: string
  text: string | null
  /** It looks like the answer, and is none. */
  isWrong?: boolean
}

export interface GivenQuestion {
  question: string
  right: readonly RightPlace[]
}

/** What cannot be taken of one of many questions, by its number from 0. */
export interface QuestionProblem {
  at: number
  why: 'no_question' | 'too_long' | 'no_words' | 'no_document' | 'no_text' | 'too_many'
  /** The document that was named. */
  document: string | null
}

export interface QuestionsParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** Which bases are searched in an index of the company. */
  outside?: Pick<OutsideOfBases, 'of'>
  /** There is something to write or to measure. */
  ring(): void
}

export class KnownQuestions {
  constructor(private readonly parts: QuestionsParts) {}

  /** The places of an answer are kept by the documents and versions of the base, and an index of the company has neither. */
  private staysHere(areaId: string, id: string): void {
    const index = this.parts.outside?.of(areaId, id)
    if (index) throw standsOutside(index, 'Known questions are for bases whose documents lie in the Runtime.')
  }

  /** The newest first. */
  list(areaId: string, asker: Asker, id: string, { after = null, limit, ...filter }: QuestionFilter & { after?: string | null; limit?: number }): Promise<{ questions: QuestionView[]; count: number; counts: QuestionCounts; drafting: DraftingRow | null }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change')
      const rows = await listKnownQuestions(tx, id, { ...filter, after, ...(limit !== undefined && { limit }) })
      return { questions: await viewsOf(tx, base, may.search ? readerOf(asker) : null, rows), count: await countKnownQuestions(tx, id, filter), counts: await questionCounts(tx, id), drafting: await getDrafting(tx, id) }
    }, 'questions.list')
  }

  /**
   * Somebody says of a part that a search has found whether it answers their question. `is` null: they take it back. The question is a known one from
   * then on, also when a model had drafted it. Null: nothing is left of it, because it was there for this mark alone.
   */
  async mark(areaId: string, asker: Asker, id: string, question: string, seen: PartSeen, is: 'right' | 'wrong' | null): Promise<QuestionView | null> {
    const asked = usable(question)
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      this.staysHere(areaId, id)
      const document = await documentAt(tx, base, seen.document, await editionFor(tx, base, may, seen.version))
      const part = document && (await readDocumentParts(tx, document.id)).find(({ number }) => number === seen.part)
      if (!document || !part) throw new BaseRefused('not_there', 'There is no such part in this version of the knowledge base.')
      const before = await findKnownQuestion(tx, id, asked)
      if (!before && is === null) return null
      const marked = before?.marks ?? []
      const isIt = ({ name, passage }: Mark) => name === document.name && passage !== null && isSameText(passage, part.text)
      // whoever takes back what was said of the whole document means that
      const isOfAll = is === null && !marked.some(isIt)
      const others = marked.filter((mark) => !isIt(mark) && !(isOfAll && mark.name === document.name && mark.passage === null))
      const marks = is === null ? others : [...others, { name: document.name, title: document.title, place: part.place, passage: part.text, isRight: is === 'right' }]
      if (marks.length > MOST_MARKS) throw new BaseRefused('bad_question', `A question can have ${MOST_MARKS} marked parts, and this one has them already.`)
      if (before && is === null && marks.length === 0 && before.from === 'search') {
        await removeKnownQuestions(tx, id, [before.id])
        await this.note(tx, base, asker, 'removed', 1)
        return null
      }
      const at = this.parts.clock.now()
      if (!before) await hasRoom(tx, id, 1)
      const known = before?.id ?? (await addKnownQuestion(tx, id, { question: asked, state: 'known', from: 'search', madeBy: madeByOf(asker) }, at)).id
      if (before?.state === 'draft') await setKnownQuestion(tx, id, known, { question: before.question, state: 'known' }, at)
      if (!before || !Bun.deepEquals(before.marks, marks)) {
        await setMarks(tx, id, known, marks, at)
        await this.note(tx, base, asker, 'marked', 1)
      } else if (before.state === 'draft') await this.note(tx, base, asker, 'approved', 1)
      return (await this.viewOf(tx, base, asker, known, may.search))!
    }, 'questions.mark')
  }

  /** One that somebody has written. The same question again gets these places beside the ones that it has. */
  async add(areaId: string, asker: Asker, id: string, given: GivenQuestion): Promise<QuestionView> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      this.staysHere(areaId, id)
      const { problems, taken } = await this.take(tx, base, asker, [given], 'hand')
      if (problems[0]) throw refusedFor(problems[0])
      await this.note(tx, base, asker, 'added', 1)
      return (await this.viewOf(tx, base, asker, taken[0]!, may.search))!
    }, 'questions.add')
  }

  /** Many at once, as from a table. What cannot be taken is named, and all others come. `isTry`: nothing is kept, and the answer is the same. */
  async addMany(areaId: string, asker: Asker, id: string, given: readonly GivenQuestion[], { isTry }: { isTry: boolean }): Promise<{ added: number; problems: QuestionProblem[] }> {
    class OnlyATry extends Error {
      constructor(readonly answer: { added: number; problems: QuestionProblem[] }) {
        super('a try keeps nothing')
      }
    }
    try {
      return await this.parts.store.inArea(areaId, async (tx) => {
        const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
        this.staysHere(areaId, id)
        const { problems, taken } = await this.take(tx, base, asker, given, 'file')
        const answer = { added: new Set(taken).size, problems }
        if (isTry) throw new OnlyATry(answer)
        if (answer.added > 0) await this.note(tx, base, asker, 'imported', answer.added)
        return answer
      }, 'questions.add_many')
    } catch (error) {
      if (error instanceof OnlyATry) return error.answer
      throw error
    }
  }

  /**
   * Other words, other places of the answer, or the word of a person that a draft is good. What is left out stays as it is. `seen`: when the question that
   * this one has read was changed last. When somebody else has changed it since then, nothing is changed.
   */
  async set(areaId: string, asker: Asker, id: string, question: string, { question: words, right, isGood, seen }: { question?: string; right?: readonly RightPlace[]; isGood?: true; seen?: Date }): Promise<QuestionView> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      const before = await getKnownQuestion(tx, id, question, { holds: true })
      if (!before) throw new BaseRefused('not_there', 'There is no such question in this knowledge base.')
      if (seen && seen.getTime() !== before.changedAt.getTime()) throw new BaseRefused('changed', 'Somebody else has changed this question since you have read it. Look at it once more, and then change it.')
      const at = clock.now()
      const next = { question: words === undefined ? before.question : usable(words), state: isGood ? ('known' as const) : before.state }
      if (!(await setKnownQuestion(tx, id, question, next, at))) throw new BaseRefused('exists', 'This knowledge base has the same question already.')
      if (right !== undefined) {
        const found = await marksOf(new Places(tx, base), asker, { question: next.question, right })
        if ('why' in found) throw refusedFor({ at: 0, ...found })
        const marks = [...found.marks, ...before.marks.filter(({ isRight }) => !isRight)]
        if (!Bun.deepEquals(marks, before.marks)) await setMarks(tx, id, question, marks, at)
      }
      const after = (await this.viewOf(tx, base, asker, question, may.search))!
      if (after.question !== before.question || after.state !== before.state || after.changedAt.getTime() !== before.changedAt.getTime()) await this.note(tx, base, asker, isGood && before.state === 'draft' ? 'approved' : 'changed', 1)
      return after
    }, 'questions.set')
  }

  /** With everything that was measured of them. `drafts`: all that no person has said anything about. How many. */
  async remove(areaId: string, asker: Asker, id: string, which: readonly string[] | 'drafts'): Promise<number> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      const removed = await removeKnownQuestions(tx, id, which === 'drafts' ? null : which)
      if (removed > 0) await this.note(tx, base, asker, 'removed', removed)
      return removed
    }, 'questions.remove')
  }

  /** A model writes so many questions to the texts of the base, in the background. While it still writes earlier ones, nothing new begins. */
  async draft(areaId: string, asker: Asker, id: string, wanted: number): Promise<DraftingRow> {
    const { store, clock } = this.parts
    const drafting = await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      this.staysHere(areaId, id)
      if (base.inUse === base.startsAfter) throw new BaseRefused('nothing_to_measure', 'There is no document in this knowledge base yet, so there is nothing to ask about.')
      await hasRoom(tx, id, 1)
      const at = clock.now()
      if (await beginDrafting(tx, id, { wanted, madeBy: madeByOf(asker) }, at)) await addAreaEvent(tx, clock, { type: 'base.questions_drafted', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, wanted } })
      return (await getDrafting(tx, id))!
    }, 'questions.draft')
    this.parts.ring()
    return drafting
  }

  /** What is written by now stays. */
  stopDrafting(areaId: string, asker: Asker, id: string): Promise<DraftingRow | null> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, id, 'change', { holds: true })
      await endDrafting(tx, id, null, 'stopped', this.parts.clock.now())
      return getDrafting(tx, id)
    }, 'questions.stop_drafting')
  }

  // --- Together -------------------------------------------------------------------------------------------------------------------------------

  /** The numbers of the questions that were taken, one for each that was given. */
  private async take(tx: AreaTx, base: BaseRow, asker: Asker, given: readonly GivenQuestion[], from: QuestionFrom): Promise<{ problems: QuestionProblem[]; taken: string[] }> {
    const at = this.parts.clock.now()
    const problems: QuestionProblem[] = []
    const taken: string[] = []
    const places = new Places(tx, base)
    const counts = await questionCounts(tx, base.id)
    let room = MOST_QUESTIONS - counts.known - counts.drafts
    for (const [index, one] of given.entries()) {
      const question = one.question.trim()
      const why = problemOf(question)
      const found = why ? { why, document: null } : await marksOf(places, asker, one)
      if ('why' in found) {
        problems.push({ at: index, ...found })
        continue
      }
      const before = await findKnownQuestion(tx, base.id, question)
      if (!before && room <= 0) {
        problems.push({ at: index, why: 'too_many', document: null })
        continue
      }
      const { id, isNew } = await addKnownQuestion(tx, base.id, { question, state: 'known', from, madeBy: madeByOf(asker) }, at)
      if (isNew) room--
      if (before?.state === 'draft') await setKnownQuestion(tx, base.id, id, { question: before.question, state: 'known' }, at)
      // a new mark takes the place of the one that says something else about the same text
      const old = before?.marks ?? []
      const marks = [...old.map((mark) => found.marks.find((one) => isSameMark(one, mark)) ?? mark), ...found.marks.filter((mark) => !old.some((one) => isSameMark(one, mark)))].slice(0, MOST_MARKS)
      if (!Bun.deepEquals(marks, before?.marks ?? [])) await setMarks(tx, base.id, id, marks, at)
      taken.push(id)
    }
    return { problems, taken }
  }

  private async viewOf(tx: AreaTx, base: BaseRow, asker: Asker, id: string, maySearch: boolean): Promise<QuestionView | null> {
    const row = await getKnownQuestion(tx, base.id, id)
    return row && (await viewsOf(tx, base, maySearch ? readerOf(asker) : null, [row]))[0]!
  }

  /** Never a word of a question: the record cannot be deleted, and a question can say something about a person. */
  private async note(tx: AreaTx, { id }: Pick<BaseRow, 'id'>, asker: Asker, what: Done, questions: number): Promise<void> {
    await addAreaEvent(tx, this.parts.clock, { type: 'base.questions_changed', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, what, questions } })
  }
}

const isSameMark = (one: Mark, other: Mark): boolean => one.name === other.name && (one.passage === other.passage || (one.passage !== null && other.passage !== null && isSameText(one.passage, other.passage)))

/** A document of this version by its name or, when only one is called so, by its title, whoever may read it. */
export const documentAt = async (tx: AreaTx, { shelf }: Pick<BaseRow, 'shelf'>, named: string, edition: number): Promise<BaseDocumentRow | null> =>
  (await getBaseDocument(tx, shelf, { name: named, edition, reader: null })) ?? documentCalled(tx, shelf, named, edition)

/** The documents of the version that answers, and their texts. A table with a thousand questions names the same ones again and again. */
class Places {
  private readonly documents = new Map<string, Promise<BaseDocumentRow | null>>()
  private readonly texts = new Map<string, Promise<Array<{ place: string; text: string }>>>()

  constructor(
    private readonly tx: AreaTx,
    private readonly base: BaseRow,
  ) {}

  document(named: string): Promise<BaseDocumentRow | null> {
    if (this.base.inUse === this.base.startsAfter) return Promise.resolve(null)
    return once(this.documents, named, () => documentAt(this.tx, this.base, named, this.base.inUse))
  }
  parts = ({ id }: Pick<BaseDocumentRow, 'id'>): Promise<Array<{ place: string; text: string }>> => once(this.texts, id, () => readDocumentParts(this.tx, id))
}
function once<T>(known: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  const made = known.get(key) ?? make()
  known.set(key, made)
  return made
}

async function marksOf(places: Places, asker: Asker, { right }: GivenQuestion): Promise<{ marks: Mark[] } | { why: 'no_document' | 'no_text'; document: string }> {
  const marks: Mark[] = []
  for (const { document: named, text, isWrong = false } of right) {
    const document = await places.document(named)
    if (!document) return { why: 'no_document', document: named }
    if (text === null) {
      marks.push({ name: document.name, title: document.title, place: '', passage: null, isRight: !isWrong })
      continue
    }
    // whoever may not read a document hears nothing about what stands in it
    const part = mayRead(document.readers, readerOf(asker)) ? (await places.parts(document)).find((one) => isSameText(text, one.text)) : undefined
    if (!part) return { why: 'no_text', document: named }
    marks.push({ name: document.name, title: document.title, place: part.place, passage: part.text, isRight: !isWrong })
  }
  return { marks }
}

const PROBLEMS: Record<QuestionProblem['why'], string> = {
  no_question: 'There is no question.',
  too_long: `A question can have ${LONGEST_QUESTION} letters.`,
  no_words: 'There is no word in this question for which something can be found.',
  no_document: 'There is no such document in the version that answers.',
  no_text: 'This text does not stand in the document, or it is not for you.',
  too_many: `A knowledge base can have ${MOST_QUESTIONS} questions.`,
}
const codeOf = (why: QuestionProblem['why']): BaseRefusal => (why === 'too_many' ? 'too_many_questions' : why === 'no_document' || why === 'no_text' ? 'bad_place' : 'bad_question')
const refusedFor = ({ why, document }: QuestionProblem): BaseRefused => new BaseRefused(codeOf(why), `${PROBLEMS[why]}${document === null ? '' : ` It names "${document}".`}`)
function problemOf(question: string): QuestionProblem['why'] | null {
  if (question === '') return 'no_question'
  if ([...question].length > LONGEST_QUESTION) return 'too_long'
  return searchWords(question).length === 0 ? 'no_words' : null
}
function usable(question: string): string {
  const asked = question.trim()
  const why = problemOf(asked)
  if (why) throw refusedFor({ at: 0, why, document: null })
  return asked
}
async function hasRoom(tx: AreaTx, base: string, more: number): Promise<void> {
  const { known, drafts } = await questionCounts(tx, base)
  if (known + drafts + more > MOST_QUESTIONS) throw refusedFor({ at: 0, why: 'too_many', document: null })
}

/** `reader` null: this one changes the base and does not read in it. A document that is gone has nobody left who says who may read it. */
async function viewsOf(tx: AreaTx, base: BaseRow, reader: readonly string[] | null, rows: readonly KnownQuestionRow[]): Promise<QuestionView[]> {
  const names = new Set(rows.flatMap(({ marks }) => marks.map(({ name }) => name)))
  const readers = await readersOf(tx, base.shelf, [...names])
  const isOpen = (name: string) => reader !== null && readers.has(name) && mayRead(readers.get(name)!, reader)
  return rows.map(({ marks, draft: _, ...row }) => ({ ...row, marks: marks.map(({ passage, ...mark }) => ({ ...mark, passage: isOpen(mark.name) ? passage : null, isHidden: passage !== null && !isOpen(mark.name) })) }))
}
