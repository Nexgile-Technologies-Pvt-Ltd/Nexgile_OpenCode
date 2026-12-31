/**
 * Whether a memory service of a company's own does what `calls.ts` says, asked from outside (REM-2, #2166): every call, wrong keys, two owners who must not
 * see each other, forgetting, and time. `nexgile-agents check-memory` and the page "Where memories lie" ask the same. Everything that is written for it
 * is made up, stands in an area of its own, and is deleted at the end.
 *
 * What it says about a mistake never quotes an answer: it can hold a text, or the key.
 */
import { CALLS_TO_DO_WITHOUT, type CallToDoWithout, isLeftOut, type KeptMemory, type MemoryCall, memoryCalls, type MemoryRequest, type NewMemory, readFoundMemory, readMemoryEntry, readMemoryId, readMemoryPage } from './calls.ts'

/** Everything that is looked at, in the order in which people read it, with its name. */
export const MEMORY_CHECKS = {
  write: 'write', find: 'find', read: 'read', change: 'change', delete: 'delete', list: 'list',
  forget: 'forget an owner',
  text: 'a text stays as it is',
  twice: 'the same entry twice stands once',
  pages: 'a long list is whole',
  owners: 'two owners do not see each other',
  areas: 'two areas do not see each other',
  wrong_key: 'wrong key',
  no_key: 'no key',
  time: 'answers in time',
} as const satisfies Record<MemoryCall, string> & Record<string, string>
export type MemoryCheckId = keyof typeof MEMORY_CHECKS

/** What the Runtime does where a service does not have the call. */
export const INSTEAD_OF_CALL: Readonly<Record<CallToDoWithout, string>> = {
  find: 'The Runtime itself compares which entries a question is about.',
  list: 'The Runtime asks for each entry by its id. It does not see what somebody else adds there, so it cannot delete that with a person either.',
  forget: 'The Runtime deletes the entries of a person one by one.',
}

export interface MemoryCheckLine {
  id: MemoryCheckId
  /** `missing`: the service does not have this call, and the Runtime can do without. `not_looked`: something before it was wrong. */
  is: 'ok' | 'wrong' | 'missing' | 'not_looked'
  problem: string | null
}
export interface CheckedMemory {
  lines: MemoryCheckLine[]
  /** Nothing was looked at: nobody answers there, or it does not take the right key. Null: neither. */
  stopped: { because: 'away' | 'key'; problem: string } | null
  slowestMs: number
}

/**
 * What people read, one line for the calls that are right, as they are usually all right together, and one for everything else. The command prints it,
 * and the page shows the same.
 */
export function memoryCheckLines(lines: readonly Pick<MemoryCheckLine, 'id' | 'is' | 'problem'>[]): Array<{ what: string; is: MemoryCheckLine['is']; says: string }> {
  const calls = Object.keys(MEMORY_CHECKS).slice(0, 6)
  const right = lines.filter(({ id, is }) => is === 'ok' && calls.includes(id))
  const says = { ok: () => 'ok', not_looked: () => 'not looked at', missing: (problem: string | null) => `missing. ${problem}`, wrong: (problem: string | null) => `WRONG: ${problem}` }
  return [
    ...(right.length > 0 ? [{ what: right.map(({ id }) => MEMORY_CHECKS[id]).join(', '), is: 'ok' as const, says: 'ok' }] : []),
    ...lines.filter((one) => !right.includes(one)).map(({ id, is, problem }) => ({ what: MEMORY_CHECKS[id], is, says: says[is](problem) })),
  ]
}

/** `status` null: no answer came, and `why` says in a sentence what happened instead. */
export type MemoryAnswer = { status: number; json: unknown; ms: number } | { status: null; why: string; ms: number }
/** Sends one request, with the right key, another one or none. It follows no redirect. */
export type MemoryAsk = (request: MemoryRequest, key: 'right' | 'wrong' | 'none') => Promise<MemoryAnswer>
export interface MemoryCheckOptions {
  /** So long a step of an agent waits for the service. */
  waitMs: number
  pause(ms: number): Promise<unknown>
  now(): number
  /** It finds within one owner alone, and is not asked about the whole area. */
  findsWithinOwner?: boolean
  /** It may give only so many entries and not say so: its long list is long in any case. */
  isLongAlways?: boolean
  /** Ends it in the middle. What was written is deleted all the same, when `ask` sends its requests with `untilTidy`. */
  signal?: AbortSignal
}

/** So long the service has time to show what it was told. */
const SHOWS_WITHIN_MS = 10_000
const LOOK_EVERY_MS = 250
/** So long somebody may still have the list of before. */
const SHOWS_OTHERS_MS = 2_500
const SIDE_BY_SIDE = 6
/** A service that answers slowly gets fewer entries for its long list. */
const MANY = 120
const FEW = 12
const QUICK_MS = 300
const MOST_PAGES = 1_000

const FIRST = 'A made-up customer wants letters in German.'
const AGAIN = 'A made-up customer wants letters in French.'
const CHANGED = 'A made-up customer wants letters in English, not before 5 May 2031.'
const OF_ANOTHER = 'Another made-up customer wants letters in Italian.'
const QUESTION = 'In which language does the customer want letters?'
const SIGNS = ' "Straße" \\ <b>fett</b>\tמה שלומך 北京 👩‍🔧🇪🇺 %20 & {"a": null}\n\n  a second line, '
/** As long as an entry can be, with every kind of sign, and blanks inside. */
const HARD = `Begins${SIGNS.repeat(40)}`.slice(0, 1_990).toWellFormed().trimEnd() + ' and ends.'

/** So long a check that was ended has time to take away what it has written. */
const TIDIES_WITHIN_MS = 20_000
/** The signal for the requests of a check: its own one, and when that has ended it, one that gives it the time to delete what it has written. */
export function untilTidy(signal: AbortSignal): () => AbortSignal {
  let ending: AbortSignal | null = null
  return () => (signal.aborted ? (ending ??= AbortSignal.timeout(TIDIES_WITHIN_MS)) : signal)
}

class Stopped extends Error {
  readonly because: 'away' | 'key'
  constructor(because: 'away' | 'key', problem: string) {
    super(problem)
    this.because = because
  }
}

export async function checkMemory(ask: MemoryAsk, options: MemoryCheckOptions): Promise<CheckedMemory> {
  const checker = new Checker(ask, options)
  let stopped: CheckedMemory['stopped'] = null
  try {
    await checker.look()
  } catch (error) {
    if (!(error instanceof Stopped)) throw error
    stopped = { because: error.because, problem: error.message }
  } finally {
    await checker.tidy()
  }
  return { lines: checker.lines(), stopped, slowestMs: checker.slowestMs() }
}

const random = (length: number): string => Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => (byte % 16).toString(16)).join('')
const NOBODY_THERE = 'answers 404 for an owner of whom nothing is there, must be 200 without entries'
const quoted = (call: MemoryCall): string => `"${call}"`

/** What of two texts is not the same, without a word of them. */
function otherText(given: string, got: string): string {
  if (got.length !== given.length) return `it was given ${given.length} characters, and shows ${got.length}`
  return `the character at place ${[...given].findIndex((one, at) => one !== [...got][at]) + 1} is another one`
}

class Checker {
  private readonly found = new Map<MemoryCheckId, { is: 'ok' | 'wrong' | 'missing'; problem: string | null }>()
  /** How long the answers took that somebody waits for. */
  private readonly times: number[] = []
  private readonly answered = new Set<MemoryCall>()
  private readonly area = `nexgile-check-${random(24)}`
  private readonly otherArea = `nexgile-check-${random(24)}`
  /** Everything that was written, by its area. */
  private written: Array<{ area: string; id: string }> = []
  private readonly owners = { first: random(40), second: random(40), third: random(40) }
  /** What the first entry says now, as `read` has shown it. */
  private says = FIRST

  private readonly send: MemoryAsk
  private readonly options: MemoryCheckOptions

  constructor(send: MemoryAsk, options: MemoryCheckOptions) {
    this.send = send
    this.options = options
  }

  lines(): MemoryCheckLine[] {
    return (Object.keys(MEMORY_CHECKS) as MemoryCheckId[]).map((id) => ({ id, ...(this.found.get(id) ?? { is: 'not_looked', problem: null }) }))
  }
  slowestMs = (): number => Math.max(0, ...this.times)

  /** The first thing that is wrong stays. */
  private wrong(id: MemoryCheckId, problem: string): void {
    if (this.found.get(id)?.is !== 'wrong') this.found.set(id, { is: 'wrong', problem })
  }
  private right(id: MemoryCheckId): void {
    if (!this.found.has(id)) this.found.set(id, { is: 'ok', problem: null })
  }
  private has = (call: MemoryCall): boolean => this.found.get(call)?.is !== 'missing'

  private async ask(request: MemoryRequest, key: 'right' | 'wrong' | 'none' = 'right'): Promise<MemoryAnswer> {
    this.options.signal?.throwIfAborted()
    const answer = await this.send(request, key)
    if (key === 'right') this.times.push(answer.ms)
    return answer
  }

  /** The value of a right answer. Null: it is not right, and that is written down. 404 for an entry is `gone`. */
  private async value<T>(request: MemoryRequest, read: (json: unknown) => { ok: true; value: T } | { ok: false; problem: string }): Promise<T | 'gone' | null> {
    const { call } = request
    const answer = await this.ask(request)
    if (answer.status === null) return this.no(call, answer.why)
    const { status, json } = answer
    // a call that has answered once is there: then it speaks of what was asked for
    if (isLeftOut(call, status) && !this.answered.has(call)) {
      if (!CALLS_TO_DO_WITHOUT.some((one) => one === call)) return this.no(call, `answers ${status}, and the Runtime cannot do without this call`)
      if (!this.found.has(call)) this.found.set(call, { is: 'missing', problem: INSTEAD_OF_CALL[call as CallToDoWithout] })
      return null
    }
    if (status === 404 && call !== 'write') return 'gone'
    if (status < 200 || status > 299) return this.no(call, statusWords(status))
    this.answered.add(call)
    const got = read(json)
    return got.ok ? got.value : this.no(call, got.problem)
  }
  private no(id: MemoryCheckId, problem: string): null {
    this.wrong(id, problem)
    return null
  }
  private readonly done = (): { ok: true; value: true } => ({ ok: true, value: true })

  /** Asks again until it holds, for as long as a service may need to show what it was told. */
  private async soon(is: () => Promise<boolean>): Promise<boolean> {
    const { now, pause } = this.options
    for (const until = now() + SHOWS_WITHIN_MS; ; await pause(LOOK_EVERY_MS)) {
      if (await is()) return true
      if (now() >= until) return false
    }
  }

  private entry(owner: string, text: string, memory = `memory-${random(32)}`, number = 1): NewMemory {
    const now = this.options.now()
    return { key: `${memory}/${number}`, owner, memory, agent: 'made-up/check', text, at: new Date(now).toISOString(), until: new Date(now + 86_400_000).toISOString() }
  }
  private async write(area: string, entry: NewMemory): Promise<string | null> {
    const id = await this.value(memoryCalls.write(area, entry), readMemoryId)
    if (id === null || id === 'gone') return null
    this.written.push({ area, id })
    return id
  }
  private async read(id: string, area = this.area): Promise<KeptMemory | 'gone' | null> {
    return this.value(memoryCalls.read(area, id), readMemoryEntry)
  }
  /** Whether an entry is away that has to be. Another answer than 404 is a mistake of `read` alone: null. */
  private async isGone(id: string): Promise<boolean | null> {
    const { status } = await this.ask(memoryCalls.read(this.area, id))
    if (status === 404 || (status !== null && status >= 200 && status <= 299)) return status === 404
    this.wrong('read', `answers ${status ?? 'nothing'} for an entry that is not there, must be 404`)
    return null
  }
  /** Null: it is not whole, and that is written down. */
  private async whole(owner?: string, area = this.area): Promise<KeptMemory[] | null> {
    const all: KeptMemory[] = []
    const seen = new Set<string>()
    for (let after: string | null = null; ; ) {
      const page: { entries: KeptMemory[]; next: string | null } | 'gone' | null = await this.value(memoryCalls.list(area, { owner }, after), readMemoryPage)
      if (page === null) return null
      if (page === 'gone') return this.no('list', NOBODY_THERE)
      all.push(...page.entries)
      if (page.next === null) return all
      if (seen.has(page.next) || seen.size === MOST_PAGES) return this.no('pages', 'the list has no end: "next" names a page that was there before')
      seen.add((after = page.next))
    }
  }

  async look(): Promise<void> {
    const { first, second } = this.owners
    const [one, hard] = [this.entry(first, FIRST), this.entry(first, HARD)]
    const id = await this.begin(one)
    if (id === null) return
    // ── a text comes out as it went in
    if (!(await this.shows('read', id, one))) return
    if (this.isTooSlow(2)) return
    const hardId = await this.write(this.area, hard)
    if (hardId !== null && (await this.shows('text', hardId, hard))) this.right('text')
    await this.twice(id, one)
    await this.change(id, one)

    const other = await this.write(this.area, this.entry(second, OF_ANOTHER))
    // the same owner in another area
    const elsewhere = await this.write(this.otherArea, this.entry(first, FIRST))
    if (hardId === null || other === null || elsewhere === null) return
    // a service that shows an entry a little later has not lost it
    await Promise.all([this.appears(other), this.appears(elsewhere, this.otherArea)])
    const now = { one: id, hard: hardId, other, elsewhere }
    await this.apart(now)
    await this.list(now, one)
    await this.find(now)
    await this.pages()
    this.right('write')
    await this.delete(hardId, first)
    let mine = id
    for (const key of ['wrong', 'none'] as const) {
      // what is not as it was at this point was changed or taken away before, and not with this key. So it gets a new one
      let before = await this.read(mine)
      if (before !== null && !this.isAsBefore(before)) {
        mine = (await this.write(this.area, { ...one, text: this.says })) ?? mine
        await this.appears(mine)
        before = await this.read(mine)
      }
      await this.locked(key, mine, one, this.isAsBefore(before))
    }
    const more = await this.write(this.area, this.entry(first, HARD))
    if (more !== null) {
      await this.appears(more)
      await this.forget({ ...now, one: mine, more })
    }
    for (const id of ['read', 'change', 'delete', 'owners', 'areas'] as const) this.right(id)
    this.time()
  }

  /** The first request of all says whether anybody is there, and whether the key holds. */
  private async begin(entry: NewMemory): Promise<string | null> {
    const answer = await this.ask(memoryCalls.write(this.area, entry))
    if (answer.status === null) throw new Stopped('away', answer.why)
    if (answer.status === 401 || answer.status === 403) throw new Stopped('key', `It does not take the key (${answer.status}).`)
    if (answer.status < 200 || answer.status > 299) return this.no('write', statusWords(answer.status))
    const id = readMemoryId(answer.json)
    if (!id.ok) return this.no('write', id.problem)
    this.written.push({ area: this.area, id: id.value })
    return id.value
  }

  /** Whether it shows this entry as it was given. */
  private async shows(check: MemoryCheckId, id: string, { key, text }: Pick<NewMemory, 'key' | 'text'>): Promise<boolean> {
    let got: KeptMemory | 'gone' | null = 'gone'
    await this.soon(async () => (got = await this.read(id)) === null || (got !== 'gone' && got.text === text))
    const shown = got as KeptMemory | 'gone' | null
    if (shown === null) return false
    if (shown === 'gone') this.wrong(check, `does not show an entry within ${SHOWS_WITHIN_MS / 1000} seconds`)
    else if (shown.id !== id) this.wrong(check, 'shows the entry with another id')
    else if (shown.key !== key) this.wrong(check, '"key" is not the one that it was given with the entry')
    else if (shown.text !== text) this.wrong(check, `makes another text out of what it is given: ${otherText(text, shown.text)}`)
    else return true
    return false
  }

  /** Waits until an entry can be read. What does not come in time is a mistake of whatever is looked at next. */
  private appears(id: string, area = this.area): Promise<boolean> {
    return this.soon(async () => (await this.read(id, area)) !== 'gone')
  }

  private async twice(id: string, entry: NewMemory): Promise<void> {
    const again = { ...entry, text: AGAIN }
    const other = await this.write(this.area, again)
    if (other === null) return
    if (other !== id) this.wrong('twice', 'gives an entry with a key that is there already another id, so it stands there twice')
    else if (await this.shows('twice', id, again)) this.right('twice')
  }

  /** An entry of another area is not there, even for somebody who knows its id. */
  private async apart({ elsewhere }: { elsewhere: string }): Promise<void> {
    const got = await this.ask(memoryCalls.read(this.area, elsewhere))
    if (got.status !== null && got.status >= 200 && got.status <= 299) this.wrong('areas', '"read" shows an entry of another area')
    await this.ask(memoryCalls.delete(this.area, elsewhere))
    if ((await this.read(elsewhere, this.otherArea)) === 'gone') this.wrong('areas', '"delete" deletes an entry of another area')
  }

  private async change(id: string, entry: NewMemory): Promise<void> {
    const changed = await this.value(memoryCalls.change(this.area, id, { text: CHANGED, until: entry.until }), this.done)
    if (changed === 'gone') this.wrong('change', 'answers 404 for an entry that is there')
    else if (changed !== null) await this.shows('change', id, { key: entry.key, text: CHANGED })
    const shown = await this.read(id)
    if (shown !== null && shown !== 'gone') this.says = shown.text
  }

  private async list(now: { one: string; hard: string; other: string; elsewhere: string }, { key }: NewMemory): Promise<void> {
    let all: KeptMemory[] | null = null
    const areThere = (ids: readonly string[]): boolean => ids.every((id) => all!.some((one) => one.id === id))
    await this.soon(async () => (all = await this.whole(this.owners.first)) === null || areThere([now.one, now.hard]))
    if (!this.has('list')) return
    const ofOne = all as KeptMemory[] | null
    if (ofOne === null) return
    const ids = ofOne.map(({ id }) => id)
    if (ids.includes(now.other)) this.wrong('owners', '"list" shows one owner an entry of another one')
    if (ids.includes(now.elsewhere)) this.wrong('areas', '"list" shows an entry of another area')
    if (!areThere([now.one, now.hard])) this.wrong('list', 'an entry is missing in the list of its owner')
    else if (new Set(ids).size < ids.length) this.wrong('list', 'an entry stands in the list twice')
    else if (ofOne.find(({ id }) => id === now.one)!.key !== key) this.wrong('list', '"key" is not the one that it was given with the entry')
    else if (ofOne.find(({ id }) => id === now.one)!.text !== this.says) this.wrong('list', 'shows another text than "read"')
    all = await this.whole()
    if (all === null) return
    if (!areThere([now.one, now.hard, now.other])) this.wrong('list', 'an entry is missing in the list of the whole area, without "owner"')
    if (areThere([now.elsewhere])) this.wrong('areas', '"list" shows an entry of another area')
    this.ofNobody('list', await this.value(memoryCalls.list(this.area, { owner: random(40) }, null), readMemoryPage))
    this.right('list')
  }

  private async find(now: { one: string; other: string; elsewhere: string }): Promise<void> {
    const { first, second } = this.owners
    const finds = (most: number, owner?: string) => this.value(memoryCalls.find(this.area, QUESTION, most, { owner }), readFoundMemory)
    let ids: string[] | null = null
    const isFound = await this.soon(async () => {
      const got = await finds(10, first)
      ids = got === null || got === 'gone' ? null : got.map(({ id }) => id)
      return ids === null || ids.includes(now.one)
    })
    if (ids === null) return
    if (!isFound) this.wrong('find', 'does not find an entry by a question that is about it')
    const isEverywhere = this.options.findsWithinOwner !== true
    const [few, everywhere, ofSecond] = [await finds(1, first), isEverywhere ? await finds(10) : null, await finds(10, second)]
    for (const got of [ids as string[], idsOf(ofSecond)]) if (got.includes(now.elsewhere)) this.wrong('areas', '"find" finds an entry of another area')
    if ((ids as string[]).includes(now.other) || idsOf(ofSecond).includes(now.one)) this.wrong('owners', '"find" finds an entry of another owner')
    if (idsOf(few).length > 1) this.wrong('find', 'gives more entries than "most" says')
    if (idsOf(everywhere).includes(now.elsewhere)) this.wrong('areas', '"find" finds an entry of another area')
    if (everywhere !== null && idsOf(everywhere).length === 0) this.wrong('find', 'finds nothing in the whole area, without "owner"')
    const nobody = await finds(10, random(40))
    this.ofNobody('find', nobody === 'gone' ? nobody : nobody && { entries: nobody })
    this.right('find')
  }

  /** Of an owner of whom nothing is there. 404 would say that there is no such call. */
  private ofNobody(call: 'list' | 'find', got: { entries: readonly unknown[] } | 'gone' | null): void {
    if (got === 'gone') this.wrong(call, NOBODY_THERE)
    else if (got !== null && got.entries.length > 0) this.wrong('owners', `${quoted(call)} shows entries of others for an owner of whom nothing is there`)
  }

  /** As many as no page of a list usually holds. */
  private async pages(): Promise<void> {
    if (!this.has('list')) return void this.found.set('pages', { is: 'missing', problem: 'There is no list.' })
    const { third } = this.owners
    const count = this.options.isLongAlways === true || this.times.toSorted((one, other) => one - other)[this.times.length >> 1]! <= QUICK_MS ? MANY : FEW
    const rest = Array.from({ length: count }, (_, at) => this.entry(third, `Fact ${at + 1} about a third made-up customer.`))
    const ids: string[] = []
    await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
      for (let next = rest.pop(); next !== undefined; next = rest.pop()) {
        const id = await this.write(this.area, next)
        if (id === null) rest.length = 0
        else ids.push(id)
      }
    }))
    if (ids.length < count) return
    let shown: string[] | null = null
    const isWhole = (): boolean => ids.every((id) => shown!.includes(id))
    await this.soon(async () => (shown = (await this.whole(third))?.map(({ id }) => id) ?? null) === null || isWhole())
    const all = shown as string[] | null
    if (all === null) return
    const missing = ids.filter((id) => !all.includes(id)).length
    if (missing > 0) this.wrong('pages', `${missing} of ${count} entries of one owner are not in the list, on none of its pages`)
    else if (new Set(all).size < all.length) this.wrong('pages', 'an entry stands on two pages')
    this.right('pages')
  }

  private async delete(id: string, owner: string): Promise<void> {
    if ((await this.value(memoryCalls.delete(this.area, id), this.done)) === null) return
    this.written = this.written.filter((one) => one.id !== id)
    let isGone: boolean | null = null
    await this.soon(async () => (isGone = await this.isGone(id)) !== false)
    if (isGone === false) return this.wrong('delete', `still shows an entry ${SHOWS_WITHIN_MS / 1000} seconds after it was deleted`)
    if (this.has('list') && !(await this.soon(async () => (await this.whole(owner))?.every((one) => one.id !== id) ?? true))) this.wrong('delete', 'still has an entry in its list that was deleted')
    const [again, change] = [await this.ask(memoryCalls.delete(this.area, id)), await this.ask(memoryCalls.change(this.area, id, { text: FIRST, until: new Date(this.options.now() + 86_400_000).toISOString() }))]
    if (again.status === null || (again.status !== 404 && (again.status < 200 || again.status > 299))) this.wrong('delete', `answers ${again.status ?? 'nothing'} for an entry that is not there any more, must be 404 or 204`)
    if (change.status !== 404) this.wrong('change', `answers ${change.status ?? 'nothing'} for an entry that is not there, must be 404`)
  }

  /** Every call with a key that is not the right one, or with none. */
  private isAsBefore = (got: KeptMemory | 'gone' | null): boolean => got !== null && got !== 'gone' && got.text === this.says
  private async locked(key: 'wrong' | 'none', id: string, entry: NewMemory, wasThere: boolean): Promise<void> {
    const { first } = this.owners
    const check = key === 'wrong' ? 'wrong_key' : 'no_key'
    const calls = [
      memoryCalls.read(this.area, id), memoryCalls.list(this.area, { owner: first }), memoryCalls.find(this.area, QUESTION, 10, { owner: first }), memoryCalls.write(this.area, { ...entry, text: AGAIN }),
      memoryCalls.change(this.area, id, { text: AGAIN, until: entry.until }), memoryCalls.delete(this.area, id), memoryCalls.forget(this.area, first),
    ].filter(({ call }) => this.has(call))
    for (const request of calls) {
      const { status } = await this.ask(request, key)
      // it does not have this call, and nobody has asked for it before
      if (request.call === 'forget' && status !== null && isLeftOut('forget', status)) continue
      if (status !== 401 && status !== 403) this.wrong(check, `answers ${status ?? 'nothing'} to ${quoted(request.call)}${key === 'none' ? ' without a key' : ''}, must be 401`)
    }
    const after = await this.read(id)
    if (wasThere && after !== null && !this.isAsBefore(after)) this.wrong(check, `does the work all the same: somebody ${key === 'none' ? 'without a key' : 'with another key'} has changed or deleted an entry`)
    this.right(check)
  }

  private async forget(now: { one: string; more: string; other: string; elsewhere: string }): Promise<void> {
    const { first } = this.owners
    const done = await this.value(memoryCalls.forget(this.area, first), this.done)
    if (done === null || done === 'gone') return
    const ofFirst = [now.one, now.more]
    const isForgotten = await this.soon(async () => {
      for (const id of ofFirst) if ((await this.isGone(id)) === false) return false
      return !this.has('list') || ((await this.whole(first))?.every(({ id }) => !ofFirst.includes(id)) ?? true)
    })
    if (!isForgotten) this.wrong('forget', 'still shows an entry of an owner who was forgotten')
    if ((await this.read(now.other)) === 'gone') this.wrong('forget', 'has deleted entries of another owner, too')
    if ((await this.read(now.elsewhere, this.otherArea)) === 'gone') this.wrong('areas', '"forget" has deleted entries of another area, too')
    const again = await this.ask(memoryCalls.forget(this.area, first))
    if (again.status !== null && again.status !== 404 && (again.status < 200 || again.status > 299)) this.wrong('forget', `answers ${again.status} for an owner of whom nothing is there, must be 204`)
    this.right('forget')
  }

  private isTooSlow(least: number): boolean {
    const { waitMs } = this.options
    if (this.times.filter((ms) => ms > waitMs).length < least) return false
    this.wrong('time', `an answer takes ${seconds(Math.min(...this.times.filter((ms) => ms > waitMs)))}, and a step of an agent waits ${seconds(waitMs)}`)
    return true
  }
  /** One slow answer among many costs one step. When one of ten is slow, agents often go on without the service. */
  private time(): void {
    const sorted = this.times.toSorted((one, other) => one - other)
    const usual = sorted[Math.floor(sorted.length * 0.9)] ?? 0
    if (usual > this.options.waitMs) this.wrong('time', `one of ten answers takes more than ${seconds(usual)}, and a step of an agent waits ${seconds(this.options.waitMs)}`)
    this.right('time')
  }

  /** Nothing of the check stays. What the service does not do is written down already. */
  async tidy(): Promise<void> {
    if (this.written.length === 0) return
    if (this.found.get('forget')?.is === 'ok') {
      await Promise.all(this.places().map(({ area, owner }) => this.quietly(memoryCalls.forget(area, owner))))
      return
    }
    let rest = this.written
    for (let before = Infinity; rest.length > 0 && rest.length < before; ) {
      // a service that finds an entry only in a list, and shows not all of it, has the others when the first ones are gone
      if (before !== Infinity) await this.options.pause(SHOWS_OTHERS_MS)
      before = rest.length
      rest = await this.stays(rest)
    }
    // those whose answer was lost have no id here
    const strays = this.has('list') ? (await Promise.all(this.places().map((place) => this.strays(place)))).flat() : []
    if (strays.length === 0) return
    await this.options.pause(SHOWS_OTHERS_MS)
    await this.stays(strays)
  }
  /** Where the check has written. */
  private places = (): Array<{ area: string; owner: string }> => [...Object.values(this.owners).map((owner) => ({ area: this.area, owner })), { area: this.otherArea, owner: this.owners.first }]
  private quietly = (request: MemoryRequest): Promise<MemoryAnswer | null> => this.send(request, 'right').catch(() => null)
  /** Deletes these, and gives those that it could not. */
  private async stays(some: Array<{ area: string; id: string }>): Promise<Array<{ area: string; id: string }>> {
    const [left, stays] = [[...some], [] as typeof some]
    await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
      for (let one = left.pop(); one !== undefined; one = left.pop()) if (!isDone(await this.quietly(memoryCalls.delete(one.area, one.id)))) stays.push(one)
    }))
    return stays
  }
  private async strays({ area, owner }: { area: string; owner: string }): Promise<Array<{ area: string; id: string }>> {
    const found: Array<{ area: string; id: string }> = []
    let after: string | null = null
    for (let page = 0; page === 0 || (after !== null && page < MANY); page++) {
      const answer: MemoryAnswer | null = await this.quietly(memoryCalls.list(area, { owner }, after))
      const read = answer !== null && answer.status !== null && isDone(answer) ? readMemoryPage(answer.json) : null
      if (!read?.ok) break
      found.push(...read.value.entries.map(({ id }) => ({ area, id })))
      after = read.value.next
    }
    return found
  }
}

const isDone = (answer: { status: number | null } | null): boolean => answer !== null && answer.status !== null && answer.status >= 200 && answer.status <= 299
const idsOf = (found: Array<{ id: string }> | 'gone' | null): string[] => (Array.isArray(found) ? found.map(({ id }) => id) : [])
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`

function statusWords(status: number): string {
  if (status === 401 || status === 403) return `answers ${status}, although the key is right`
  if (status >= 300 && status <= 399) return `answers with a redirect (${status}). Give the address where the service itself is`
  return `answers ${status}`
}
