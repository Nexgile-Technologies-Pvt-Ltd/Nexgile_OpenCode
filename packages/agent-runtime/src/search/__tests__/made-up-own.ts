/** A made-up store in which the Runtime keeps indexes of its own (KBS-7): strict about what it takes, with faults that a test orders, and over HTTP too, so that a program can be killed while it writes. */
import type { OwnIndexPlace, OwnIndexPlaces } from '../index.ts'
import { EVERYBODY, IndexAway, type OwnIndex, type OwnPart, StoreProblem } from '../stores/index.ts'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
type What = 'make' | 'put' | 'remove' | 'drop' | 'near'

export class MadeUpOwn {
  readonly indexes = new Map<string, { size: number; hasTexts: boolean; parts: Map<string, OwnPart> }>()
  /** The texts of the questions, only of an index with texts. */
  readonly questions: string[] = []
  readonly calls: Record<What, number> = { make: 0, put: 0, remove: 0, drop: 0, near: 0 }
  /** What a program did that it must never do. */
  readonly mistakes: string[] = []
  /** Rejects in place of the next answers, by the kind of the call. */
  fault: ((what: What) => Error | null) | null = null
  /** Whoever wants to change the answer of a search. */
  answers: ((found: Array<{ document: string; number: number; likeness: number }>) => Array<{ document: string; number: number; likeness: number }>) | null = null
  /** Before each call. */
  before: ((what: What) => Promise<void> | void) | null = null
  private readonly writing = new Map<string, number>()

  readonly own: OwnIndex<null> = {
    atOnce: 100,
    names: { begins: 'nexgile', between: '-' },
    make: (_, name, size, __, hasBegun, hasTexts = false) => this.call('make', name, () => {
      if (!/^nexgile-[a-z0-9-]{1,180}$/.test(name)) throw new StoreProblem('strange', `"${name}" is no name here.`)
      if (this.indexes.has(name)) {
        if (!hasBegun) this.mistakes.push(`"${name}" was made twice`)
        return 'there'
      }
      this.indexes.set(name, { size, hasTexts, parts: new Map() })
      return 'made'
    }),
    put: (_, name, parts) => this.call('put', name, () => {
      const { size, hasTexts, parts: there } = this.of(name)
      if (parts.length === 0 || parts.length > 100) this.mistakes.push(`${parts.length} parts at once`)
      for (const one of parts) {
        if (!UUID.test(one.id) || one.vector.length !== size || one.readers.length === 0 || one.since >= one.until) throw new StoreProblem('strange', `A part is not right: ${JSON.stringify({ ...one, vector: one.vector.length })}`)
        if (!hasTexts && (one.text !== undefined || one.title !== undefined)) this.mistakes.push('a text came, and nobody has allowed it')
        const same = there.get(one.id)
        if (same && (same.document !== one.document || same.number !== one.number)) this.mistakes.push(`${one.id} is of two parts`)
        there.set(one.id, { ...one, vector: Float32Array.from(one.vector) })
      }
    }),
    remove: (_, name, ids) => this.call('remove', name, () => {
      const { parts } = this.of(name)
      if (ids.length === 0) this.mistakes.push('nothing was removed')
      for (const id of ids) parts.delete(id)
    }),
    drop: (_, name) => this.call('drop', name, () => void this.indexes.delete(name)),
    near: (_, name, { vector, question, most, version, readers, documents }) => this.call('near', null, () => {
      const { size, hasTexts, parts } = this.of(name)
      if (question !== undefined) this.questions.push(question)
      if (question !== undefined && !hasTexts) this.mistakes.push('a question came, and nobody has allowed it')
      if (vector.length !== size) throw new StoreProblem('strange', `The question has ${vector.length} numbers.`)
      const likeness = (one: ArrayLike<number>) => Array.from(one).reduce((so, number, i) => so + number * vector[i]!, 0)
      const found = [...parts.values()]
        .filter((one) => one.since <= version && one.until > version && (readers === null || one.readers.some((its) => its === EVERYBODY || readers.includes(its))) && (documents === null || documents.includes(one.document)))
        .map((one) => ({ document: one.document, number: one.number, likeness: likeness(one.vector) }))
        .sort((a, b) => b.likeness - a.likeness).slice(0, most)
      return this.answers ? this.answers(found) : found
    }),
  }

  private of(name: string) {
    const found = this.indexes.get(name)
    if (!found) throw new StoreProblem('no_index', `The made-up store has no index "${name}".`)
    return found
  }
  private async call<T>(what: What, writes: string | null, work: () => T): Promise<T> {
    this.calls[what]++
    if (writes !== null) {
      if ((this.writing.get(writes) ?? 0) > 0) this.mistakes.push(`two write into "${writes}" at once`)
      this.writing.set(writes, (this.writing.get(writes) ?? 0) + 1)
    }
    try {
      await this.before?.(what)
      const fault = this.fault?.(what)
      if (fault) throw fault
      return work()
    } finally {
      if (writes !== null) this.writing.set(writes, this.writing.get(writes)! - 1)
    }
  }

  /** The place of a base in it. `mayWrite` is held to, as the lines of the real stores do. */
  place(more: Partial<OwnIndexPlace> = {}, own = this.own): OwnIndexPlace {
    const guarded: OwnIndex<null> = { ...own, ...(Object.fromEntries((['make', 'put', 'remove', 'drop'] as const).map((what) => [what, () => { throw new StoreProblem('read_only', 'Nobody said that this may write.') }])) as unknown as Pick<OwnIndex<null>, 'make' | 'put' | 'remove' | 'drop'>) }
    return {
      connection: 'vectors', title: 'The made-up store', whose: 'The made-up store at https://vectors.example.test', place: 'place-1', texts: false, names: own.names,
      run: async ({ timeoutMs, signal, mayWrite }, work) => {
        const within = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])])
        const away = Promise.withResolvers<never>()
        away.promise.catch(() => {})
        within.addEventListener('abort', () => away.reject(signal?.aborted ? signal.reason : new IndexAway('too_slow', 'The made-up store did not answer in time.', true)))
        return Promise.race([work(mayWrite ? own : guarded, null, within), away.promise])
      },
      ...more,
    }
  }

  /** The same one for another program. */
  serve(): { url: string; stop(): Promise<void> } {
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1', maxRequestBodySize: 64 * 1024 * 1024,
      fetch: async (request) => {
        const { what, asked } = (await request.json()) as { what: What; asked: any[] }
        try {
          const answer = await (this.own[what] as (...given: any[]) => Promise<unknown>)(null, ...asked)
          return Response.json({ answer: answer ?? null })
        } catch (error) {
          return Response.json({ code: (error as { code?: string }).code ?? 'strange', message: (error as Error).message }, { status: 500 })
        }
      },
    })
    return { url: server.url.href, stop: () => server.stop(true) }
  }
}

/** The made-up store of another program. */
export function ownAt(url: string): OwnIndex<null> {
  const ask = async (what: What, asked: unknown[], signal: AbortSignal): Promise<any> => {
    const response = await fetch(url, { method: 'POST', signal, body: JSON.stringify({ what, asked }) })
    const said = (await response.json()) as { answer: unknown; code: string; message: string }
    if (response.ok) return said.answer
    throw said.code === 'no_index' ? new StoreProblem('no_index', said.message) : new IndexAway(said.code, said.message, true)
  }
  const { atOnce, names } = new MadeUpOwn().own
  return {
    atOnce, names,
    make: (_, name, size, signal, hasBegun = false, hasTexts = false) => ask('make', [name, size, null, hasBegun, hasTexts], signal),
    put: (_, name, parts, signal) => ask('put', [name, parts.map((one) => ({ ...one, vector: Array.from(one.vector) }))], signal),
    remove: (_, name, ids, signal) => ask('remove', [name, ids], signal),
    drop: (_, name, signal) => ask('drop', [name], signal),
    near: (_, name, { signal, vector, ...asked }) => ask('near', [name, { ...asked, vector: Array.from(vector) }], signal),
  }
}

export const placesOf = (all: ReadonlyMap<string, OwnIndexPlace>): OwnIndexPlaces => ({ of: (_, base) => all.get(base) ?? null, all: () => all, isIn: () => all.size > 0 })
