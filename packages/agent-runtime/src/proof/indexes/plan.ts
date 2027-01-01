/**
 * The check of a connection to an index (RDY-4, docs/agents/check-a-connection.md). An index of the company is only read. Where the Runtime may keep an
 * index of its own, the check makes one, writes 10,000 parts into it, changes and removes some, and takes it away again.
 *
 * What is nearest is worked out here a second time over all parts, so that it is known how much of it the store finds.
 */
import { filesOf, partsIn } from '../../search/own-marks.ts'
import { EVERYBODY, IndexAway, type IndexFields, type IndexHit, type IndexLook, type IndexPlace, NO_END, type OwnFiles, type OwnIndex, ownName, type OwnPart, StoreProblem, type Work } from '../../search/stores/index.ts'
import { Noted, notTried, Refused, stepsWith } from '../noted.ts'
import { type Found, NotNow, type ProofPlan, type ProofStep, waited } from '../proof.ts'
import { type StepName, versionIn } from '../results.ts'
import { likeness, type Vectors, vectorsOf } from './vectors.ts'

export interface IndexDoor {
  /** The name of the store as the settings write it, and as people do. */
  system: string
  title: string
  /** `read`: an index of the company. `write`: the Runtime may make one of its own. */
  use: 'read' | 'write'
  /** The index of the company, and which of its fields is which. */
  index: string | null
  fields: IndexFields | null
  /** An administrator has said that the texts of the parts may lie there. */
  texts: boolean
  /** It keeps whole files, cuts them itself and makes the vectors itself. `model`: which one it uses for that. */
  keepsFiles: { model: string } | null
  /** Rejects with an `IndexAway` or a `StoreProblem`. */
  run<T>(around: { timeoutMs: number; signal: AbortSignal; mayWrite?: true }, work: Work<T>): Promise<T>
}
export interface IndexProof {
  door: IndexDoor
  /** How many numbers the vectors of the area have. */
  size: number
  /** Where the Runtime may make an index, and this check may not: it signs in and looks at the rights. */
  onlyReads?: boolean
  /** Writes down the name of the index that is about to be made, and that it is gone again. */
  makes(name: string): Promise<void>
  isGone(name: string): Promise<void>
  /** That many parts, 10,000 without it. */
  parts?: number
  close?(): void | Promise<void>
}

export const MANY_PARTS = 10_000
const [ASKED_MS, MADE_MS, WRITTEN_MS] = [30_000, 180_000, 60_000]
/** What was written is found at once, in a moment, or after hours in a store that says so. */
const FOUND_WITHIN_MS = 60_000
/** For all of the many parts. A store that takes only few requests in a minute gets as many parts as fit in it. */
const MANY_WITHIN_MS = 5 * 60_000
const QUESTIONS = 30
const NEAREST = 10
/** So much of what is nearest a store finds at the least: `docs/agents/company-index.md` says 97 of 100, and here the vectors lie closer together. */
const FOUND_OF_100 = 90
const IN_DOCUMENT = 10
/** Of a store that keeps whole files. */
const PARTS_IN_FILE = 500
const [ONE, OTHER] = ['role:nexgile-check-one', 'role:nexgile-check-other']
const WORD = 'nexgilecheck'
/** A part whose vector has another length. */
const WRONG = 1_000_001

const uuid = (n: number): string => `00000000-0000-5000-8000-${n.toString(16).padStart(12, '0')}`
const documentOf = (n: number): string => uuid(0x1000000 + Math.floor(n / IN_DOCUMENT))

class Asking extends Noted {
  constructor(private readonly door: IndexDoor, signal: AbortSignal) {
    super(signal)
  }
  ask<T>(work: Work<T>, { timeoutMs = ASKED_MS, mayWrite }: { timeoutMs?: number; mayWrite?: true } = {}): Promise<T> {
    return this.timed(() => this.door.run({ timeoutMs, signal: this.signal, ...(mayWrite && { mayWrite }) }, work)).catch((error: unknown) => { throw inWords(error) })
  }
  files<T>(work: <Line>(own: OwnFiles<Line>, line: Line, signal: AbortSignal) => Promise<T>, timeoutMs = ASKED_MS): Promise<T> {
    return this.ask((store, line, signal) => work(store.ownFiles!, line, signal), { timeoutMs, mayWrite: true })
  }
  own<T>(work: <Line>(own: OwnIndex<Line>, line: Line, signal: AbortSignal) => Promise<T>, timeoutMs = ASKED_MS): Promise<T> {
    return this.ask((store, line, signal) => work(store.own!, line, signal), { timeoutMs, mayWrite: true })
  }
}
const NOT_SIGNED_IN = new Set(['sign_in_needed', 'no_secret', 'no_connection', 'no_person'])
function inWords(error: unknown): unknown {
  if (error instanceof StoreProblem) return new Refused(error.code, error.message)
  if (!(error instanceof IndexAway)) return error
  if (NOT_SIGNED_IN.has(error.code)) return new NotNow('sign_in', error.code, undefined, error.message)
  if (['busy', 'too_many_calls'].includes(error.code)) return new NotNow('busy', error.code, undefined, error.message)
  return error.mayPass && error.code !== 'timeout' ? new NotNow('away', error.code, undefined, error.message) : new Refused(error.code, error.message)
}

export function indexPlan({ door, size: wanted, onlyReads = false, makes, isGone, parts: many = MANY_PARTS, close }: IndexProof): ProofPlan {
  const step = stepsWith<Asking, StepName<'index'>>((signal) => new Asking(door, signal))
  const isOwn = door.use === 'write' && !onlyReads
  const { index, fields } = door
  let look: IndexLook | null = null
  let some: IndexHit[] = []
  let version: string | null = null
  let name = ''
  /** Until what was written is found, and `null` when this store says that it can take long. */
  let takesLong = false
  let vectors: Vectors
  let size = wanted
  const place = (): IndexPlace => ({ index: index!, fields: fields!, look: look!, also: [] })

  /** An account may be kept from seeing it. */
  const hears = async (asking: Asking): Promise<void> => {
    version = versionIn(await asking.ask((store, line, signal) => store.version?.(line, signal) ?? Promise.resolve(null)).catch(() => null))
  }
  const partOf = (n: number, more: Partial<OwnPart> = {}): OwnPart => ({
    id: uuid(n), document: documentOf(n), number: n % IN_DOCUMENT, vector: more.vector ?? vectors.part(n), since: 1, until: NO_END, readers: [n % 5 === 0 ? ONE : n % 5 === 1 ? OTHER : EVERYBODY],
    ...(door.texts && { text: `${WORD} ${n}`, title: 'The check of Nexgile' }), ...more,
  })
  const near = (asking: Asking, { vector, version = 1, readers = null, most = NEAREST }: { vector: ArrayLike<number>; version?: number; readers?: readonly string[] | null; most?: number }): Promise<string[]> =>
    asking.own((own, line, signal) => own.near(line, name, { vector, ...(door.texts && { question: WORD }), most, version, readers, documents: null, signal })).then((found) => found.map((one) => `${one.document}#${one.number}`))
  const keyOf = (n: number): string => `${documentOf(n)}#${n % IN_DOCUMENT}`
  /** Asks until it is so. False: not yet, and that is usual there. */
  const until = async (asking: Asking, isRight: () => Promise<boolean>): Promise<boolean> => {
    const end = performance.now() + (takesLong ? FOUND_WITHIN_MS / 4 : FOUND_WITHIN_MS)
    for (let wait = 100; ; wait = Math.min(2_000, wait * 2)) {
      if (await isRight()) return true
      if (performance.now() > end) return false
      await waited(wait, asking.signal)
    }
  }
  const late = (asking: Asking, at: string | null, ours: string, theirs: string): Found | undefined => {
    if (takesLong) return { state: 'not_tried', why: 'takes_long' }
    asking.apart('not_found', at, ours, theirs)
    return undefined
  }

  const steps: ProofStep[] = [
    step('sign_in', async (asking) => {
      if (index !== null) {
        look = await asking.ask((store, line, signal) => store.look(line, index, signal))
        return hears(asking)
      }
      // one that is not there is a good answer: whoever is not signed in does not get it
      name = await asking.ask((store) => Promise.resolve(ownName({ names: (store.own ?? store.ownFiles)!.names }, { area: 'check', base: '', chance: String(Math.floor(Math.random() * 1e6)).padStart(6, '0') })))
      await asking.ask((store, line, signal) => store.look(line, name, signal)).catch((error: unknown) => { if (!(error instanceof Refused) || error.code !== 'no_index') throw error })
      await hears(asking)
    }, { needs: [] }),
    step('rights', async (asking) => {
      const more = await asking.ask((store, line, signal) => store.tooMuch?.(line, door.use, signal) ?? Promise.resolve(null))
      if (more === null) return { why: 'not_said', ms: null }
      for (const right of more) asking.apart('right', null, door.use === 'write' ? 'an index of its own' : 'only reads', right)
      return undefined
    }),
    ...(index === null || fields === null ? (['fields', 'read', 'words', 'meaning', 'one'] as const).map((one) => notTried(one, 'own_index')) : [
      step('fields', () => {
        const { fields: there, isWhole } = look!
        const asking = new Asking(door, new AbortController().signal)
        for (const [which, called] of Object.entries(fields)) if (called !== undefined && isWhole && !there.some((one) => one.name === called)) asking.apart('missing', which, 'a field', 'nothing')
        const vector = there.find((one) => one.name === fields.vector)
        if (vector?.size && vector.size !== wanted) asking.apart('count', 'vector', `${wanted} numbers`, `${vector.size} numbers`)
        return Promise.resolve({ differs: asking.differs, facts: { fields: there.length, ...(look!.parts !== null && { parts: look!.parts }) }, ms: null })
      }),
      step('read', async (asking) => {
        some = await asking.ask((store, line, signal) => store.some(line, place(), 20, signal))
        if (some.length === 0) asking.apart('missing', null, 'some parts', 'nothing')
        else if (!some.some(({ values }) => typeof values[fields.text] === 'string')) asking.apart('kind', 'text', 'a text', 'something else')
        return { facts: { parts: some.length } }
      }, { needs: ['sign_in', 'fields'] }),
      step('words', async (asking) => {
        const { words, question } = await asking.ask((store) => Promise.resolve(store.can(place())))
        if (words === null && !question) return { why: 'not_there', ms: null }
        // the longest word of a part finds this part
        const [part, word] = some.map((one) => [one, String(one.values[fields.text] ?? '').toLowerCase().match(/[\p{L}\d]{4,30}/gu)?.toSorted((a, b) => b.length - a.length)[0]] as const).find(([, one]) => one !== undefined) ?? []
        if (!part || word === undefined) return { why: 'not_there', ms: null }
        const found = await asking.ask((store, line, signal) => (words === null ? store.byQuestion!(line, place(), { question: word, most: 50, filter: null, signal }) : store.byWords(line, place(), { words: [word], most: 50, filter: null, signal })))
        if (!found.some(({ id }) => id === part.id) && found.length < 50) asking.apart('not_found', null, 'a part by one of its words', `${found.length} other parts`)
        return { facts: { parts: found.length } }
      }, { needs: ['sign_in', 'read'] }),
      step('meaning', async (asking) => {
        const vector = look!.fields.find((one) => one.name === fields.vector)
        if (!vector || !(await asking.ask((store) => Promise.resolve(store.can(place()).meaning)))) return { why: 'not_there', ms: null }
        const found = await asking.ask((store, line, signal) => store.byMeaning(line, place(), { vector: vectorsOf(vector.size ?? wanted).question(), most: NEAREST, filter: null, signal }))
        if (found.length === 0) asking.apart('not_found', null, 'the nearest parts', 'nothing')
        for (const { likeness: like } of found) if (like !== null && !(like >= -1 && like <= 1)) asking.apart('value', null, 'a likeness from -1 to 1', 'another number')
        return { facts: { parts: found.length } }
      }, { needs: ['sign_in', 'read'] }),
      step('one', async (asking) => {
        const [part] = some
        const again = await asking.ask((store, line, signal) => store.one(line, place(), part!.id, signal)).catch((error: unknown) => { if (error instanceof Refused && error.code === 'cannot') return undefined; throw error })
        if (again === undefined) return { why: 'not_there', ms: null }
        if (again === null) asking.apart('not_found', null, 'a part by its id', 'nothing')
        else if (again.values[fields.text] !== part!.values[fields.text]) asking.apart('value', 'text', 'the same text', 'another one')
        return undefined
      }, { needs: ['sign_in', 'read'] }),
    ]),
    ...(isOwn ? (door.keepsFiles ? fileSteps(door.keepsFiles.model) : ownSteps()) : (['make', 'write', 'near', 'readers', 'change', 'delete', 'many', 'slow', 'other_size', 'drop'] as const).map((one) => notTried(one, 'only_reads'))),
  ]

  function ownSteps(): ProofStep[] {
    /** The parts 0 to 4: two for one reader alone, and the others for everybody. */
    const few = [0, 1, 2, 3, 4]
    const after = (one: StepName<'index'>) => ({ needs: ['sign_in', one] as const })
    return [
      step('make', async (asking) => {
        const about = await asking.ask((store) => Promise.resolve({ longest: store.own!.longest ?? Infinity, isLong: store.own!.takesLong === true }))
        takesLong = about.isLong
        size = Math.min(wanted, about.longest)
        vectors = vectorsOf(size)
        if (name === '') name = await asking.ask((store) => Promise.resolve(ownName(store.own!, { area: 'check', base: '', chance: String(Math.floor(Math.random() * 1e6)).padStart(6, '0') })))
        await makes(name)
        const made = await asking.own((own, line, signal) => own.make(line, name, size, signal, false, door.texts), MADE_MS)
        if (made === 'there') asking.apart('added', null, 'a new index', 'one that was there')
        return { facts: { numbers: size } }
      }),
      step('write', (asking) => asking.own((own, line, signal) => own.put(line, name, few.map((n) => partOf(n)), signal), WRITTEN_MS), after('make')),
      step('near', async (asking) => {
        const begun = performance.now()
        const isFound = await until(asking, async () => { const found = await near(asking, { vector: vectors.part(2) }); return found[0] === keyOf(2) && found.length === few.length })
        return isFound ? { facts: { found_after_ms: Math.round(performance.now() - begun) } } : late(asking, null, 'the nearest part, and all 5', 'another answer')
      }, after('write')),
      step('readers', async (asking) => {
        for (const [readers, may] of [[[ONE], [0, 2, 3, 4]], [[OTHER], [1, 2, 3, 4]], [[], [2, 3, 4]]] as const) {
          const found = await near(asking, { vector: vectors.part(0), readers })
          const others = found.filter((one) => !may.some((n) => keyOf(n) === one)).length
          if (others > 0) asking.apart('added', null, 'no part of others', `${others} parts of others`)
          if (found.length - others !== may.length) asking.apart('count', null, `${may.length} own parts`, `${found.length - others} own parts`)
        }
      }, after('near')),
      step('change', async (asking) => {
        // another vector under the same id, and a version from which on it is not there any more
        await asking.own((own, line, signal) => own.put(line, name, [partOf(3, { vector: vectors.part(7) }), partOf(4, { until: 2 })], signal), WRITTEN_MS)
        const isChanged = await until(asking, async () => (await near(asking, { vector: vectors.part(7) }))[0] === keyOf(3) && !(await near(asking, { vector: vectors.part(4), version: 2 })).includes(keyOf(4)))
        return isChanged ? undefined : late(asking, null, 'the changed part in place of the old one', 'the old one')
      }, after('near')),
      step('delete', async (asking) => {
        await asking.own((own, line, signal) => own.remove(line, name, [uuid(2), uuid(999_999)], signal), WRITTEN_MS)
        const isGone = await until(asking, async () => !(await near(asking, { vector: vectors.part(2) })).includes(keyOf(2)))
        return isGone ? undefined : late(asking, null, 'nothing', 'the part that was taken out')
      }, after('near')),
      step('many', manyParts, after('near')),
      step('slow', async (asking) => {
        // a search is answered while parts are written
        const { atOnce } = await asking.own((own) => Promise.resolve({ atOnce: own.atOnce }))
        const writing = asking.own((own, line, signal) => own.put(line, name, Array.from({ length: atOnce }, (_, n) => partOf(n + 10)), signal), WRITTEN_MS)
        let answers = 0
        let isWriting = true
        await Promise.all([writing.finally(() => { isWriting = false }), (async () => {
          do {
            if ((await near(asking, { vector: vectors.part(20) })).length === 0) asking.apart('missing', null, 'an answer while it is written', 'nothing')
            answers++
          } while (isWriting)
        })()])
        return { facts: { answers } }
      }, after('many')),
      step('other_size', async (asking) => {
        const other = vectorsOf(size + 8).part(0)
        const saidTo = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: unknown) => { if (error instanceof Refused) return error.code; throw error })
        if ((await saidTo(asking.own((own, line, signal) => own.put(line, name, [partOf(WRONG, { vector: other })], signal)))) === null) {
          // a database of documents takes it, and its index leaves it out
          if ((await near(asking, { vector: vectors.part(0), most: 50 })).includes(keyOf(WRONG))) asking.apart('taken', 'write', 'no', 'yes')
        }
        // it can say no when the part is there already, because its index over the vectors cannot take it
        await asking.own((own, line, signal) => own.remove(line, name, [uuid(WRONG)], signal))
        // no answer is a no, too
        let found = 0
        if ((await saidTo(near(asking, { vector: other }).then((all) => { found = all.length }))) === null && found > 0) asking.apart('taken', 'search', 'no', 'yes')
      }, after('near')),
      step('drop', async (asking) => {
        await asking.own((own, line, signal) => own.drop(line, name, signal), MADE_MS)
        const isDropped = await until(asking, () => asking.ask((store, line, signal) => store.look(line, name, signal)).then(() => false, (error: unknown) => { if (error instanceof Refused) return error.code === 'no_index'; throw error }))
        if (isDropped || takesLong) await isGone(name)
        else asking.apart('not_ended', null, 'no index', 'the index is still there')
      }, after('make')),
    ]
  }

  /** What the search holds about its parts in place of the store, the Runtime tests with its own programs, and there is nothing over there to try. */
  function fileSteps(model: string): ProofStep[] {
    let there = ''
    const sent: string[] = []
    const textOf = (n: number): string => `The part ${n} of the check says ${WORD}${n}.`
    const put = async (asking: Asking, document: number, from: number, count: number): Promise<void> => {
      const file = await asking.files((own, line, signal) => own.put(line, there, { name: uuid(document), text: filesOf('The check of Nexgile', Array.from({ length: count }, (_, at) => ({ number: at + 1, text: textOf(from + at) })), own.longest)[0]! }, signal), WRITTEN_MS)
      if (file === null) asking.apart('refusal', null, 'a file of text', 'a file that it cannot read')
      else sent.push(file)
    }
    const documents = async (asking: Asking, question: string): Promise<string[]> => partsIn(await asking.files((own, line, signal) => own.near(line, there, { question, most: NEAREST, signal }))).map(({ document }) => document)
    const after = (one: StepName<'index'>) => ({ needs: ['sign_in', one] as const })
    return [
      step('make', async (asking) => {
        if (name === '') name = await asking.files((own) => Promise.resolve(ownName(own, { area: 'check', base: '', chance: String(Math.floor(Math.random() * 1e6)).padStart(6, '0') })))
        await makes(name)
        there = await asking.files((own, line, signal) => own.make(line, name, model, signal), MADE_MS)
      }),
      step('write', async (asking) => { for (const n of [1, 2, 3]) await put(asking, n, n, 1) }, after('make')),
      step('near', async (asking) => {
        const begun = performance.now()
        const isFound = await until(asking, async () => { const found = await documents(asking, textOf(2)); return [1, 2, 3].every((n) => found.includes(uuid(n))) })
        if (!isFound) asking.apart('not_found', null, 'the 3 files with their marks', 'another answer')
        return { facts: { found_after_ms: Math.round(performance.now() - begun) } }
      }, after('write')),
      notTried('readers', 'keeps_files'), notTried('change', 'keeps_files'),
      step('delete', async (asking) => {
        await asking.files((own, line, signal) => own.remove(line, there, sent[0]!, signal), WRITTEN_MS)
        if (!(await until(asking, async () => !(await documents(asking, textOf(1))).includes(uuid(1))))) asking.apart('not_ended', null, 'nothing', 'the file that was taken out')
      }, after('near')),
      step('many', async (asking) => {
        const begun = performance.now()
        for (let from = 0; from < many; from += PARTS_IN_FILE) await put(asking, 1_000 + from, from, Math.min(PARTS_IN_FILE, many - from))
        const written = Math.round(performance.now() - begun)
        const files = await asking.files((own, line, signal) => own.count(line, there, signal))
        if (files !== sent.length - 1) asking.apart('count', null, `${sent.length - 1} files`, `${files} files`)
        if (!(await until(asking, async () => (await documents(asking, textOf(many - 1))).some((one) => one >= uuid(1_000))))) asking.apart('not_found', null, 'a part of the many files', 'none')
        return { facts: { parts: many, files, written_ms: written } }
      }, after('delete')),
      notTried('slow', 'keeps_files'), notTried('other_size', 'keeps_files'),
      step('drop', async (asking) => {
        await asking.files((own, line, signal) => own.drop(line, name, signal), MADE_MS)
        await isGone(name)
      }, after('make')),
    ]
  }

  async function manyParts(asking: Asking): Promise<Found> {
    const { atOnce, perMinute = Infinity } = await asking.own((own) => Promise.resolve({ atOnce: own.atOnce, perMinute: own.perMinute ?? Infinity }))
    const count = Math.min(many, Math.floor((MANY_WITHIN_MS / 60_000) * perMinute) * atOnce)
    const begun = performance.now()
    for (let from = 0; from < count; from += atOnce) {
      const next = begun + (from / atOnce) * (60_000 / perMinute)
      if (performance.now() < next) await waited(next - performance.now(), asking.signal)
      await asking.own((own, line, signal) => own.put(line, name, Array.from({ length: Math.min(atOnce, count - from) }, (_, at) => partOf(from + at)), signal), WRITTEN_MS)
    }
    const written = Math.round(performance.now() - begun)
    const facts = { parts: count, written_ms: written }
    if (!(await until(asking, async () => (await near(asking, { vector: vectors.part(count - 1) }))[0] === keyOf(count - 1)))) return { facts, ...late(asking, null, 'the last part', 'another answer') }
    let found = 0
    const took: number[] = []
    for (let n = 0; n < QUESTIONS; n++) {
      const question = vectors.question()
      const right = Array.from({ length: count }, (_, at) => [at, likeness(vectors.part(at), question)] as const).sort(([, a], [, b]) => b - a).slice(0, NEAREST).map(([at]) => keyOf(at))
      const asked = performance.now()
      const answer = new Set(await near(asking, { vector: question }))
      took.push(performance.now() - asked)
      found += right.filter((one) => answer.has(one)).length
    }
    const foundOf100 = Math.floor((100 * found) / (QUESTIONS * NEAREST))
    if (foundOf100 < FOUND_OF_100) asking.apart('not_found', null, `${FOUND_OF_100} of 100 of the nearest`, `${foundOf100} of 100`)
    return { facts: { ...facts, found_of_100: foundOf100, slowest_ms: Math.round(Math.max(...took)) } }
  }

  return {
    kind: 'index', system: door.system, title: door.title, steps, version: () => version, isWhole: isOwn, ...(close && { close }),
    takeAway: (one, signal) => door.run({ timeoutMs: MADE_MS, signal, mayWrite: true }, (store, line, ends) => (store.own ?? store.ownFiles)!.drop(line, one, ends)).catch((error: unknown) => { throw inWords(error) }),
  }
}
