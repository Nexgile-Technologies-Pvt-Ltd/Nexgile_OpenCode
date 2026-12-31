/**
 * The runner's side of the thread that looks at texts (`worker.ts`, CTL-13). It starts with the first text, so a workspace without rules pays nothing for it, and
 * lives as long as the workspace has some: the signs that it gave stand for their values only as long as it does.
 */
import type { ServiceAnswer } from '@nexgile/agent-runtime/content-checks/messages'
import type { Answer, Ask, AskedFrom, Call, CheckedHere, FileRule, RulesList, TextsToCheck } from './protocol.ts'

/** Nobody could look at a text, so it goes nowhere. */
export class CheckFailed extends Error {
  constructor(readonly why: 'ended' | 'too_long' | 'failed') {
    super(`the texts could not be looked at: ${why}`)
  }
}

/** Whoever is asked where no program can say (`asks.ts`). `list`: the key of the rules, which is another one after each change of them. */
export interface AsksOthers {
  /** Which of these rules a text is about, as a model of the organisation says; null: there is none, or it did not answer. */
  subjects(rules: readonly string[], text: string, of: { list: string; from: AskedFrom | undefined }, signal: AbortSignal): Promise<readonly string[] | null>
  /** A service of the organisation, through the platform. */
  service(rule: string, text: string, of: { list: string; from: AskedFrom | undefined }, signal: AbortSignal): Promise<ServiceAnswer>
}

export interface CheckerOptions {
  /** With what the digests of values are made: the same one after a restart. */
  secret: string
  asks?: AsksOthers
  log?: (fields: Record<string, unknown>, level: 'warn' | 'error') => void
  /** How long the thread may work without a sign of life, and how long somebody who is asked may take. */
  mostMs?: number
  mostAskedMs?: number
  /** Between two tries while the names in a text cannot be looked for, and for how long it is tried. */
  againMs?: number
  patienceMs?: number
}

interface Waiting {
  resolve(value: unknown): void
  reject(error: Error): void
  stop: AbortController
  of: { list: string; from: AskedFrom | undefined }
  /** It waits for somebody who was asked, or for the thread again. */
  waits(isAsking: boolean): void
}

const MOST_MS = 180_000
const MOST_ASKED_MS = 150_000
const hidesNames = ({ rules }: RulesList): boolean => rules.some(({ what, then }) => what.kind === 'personal' && then !== 'note' && what.kinds.some((kind) => kind === 'name' || kind === 'address' || kind === 'user_name'))

export class MessageChecker {
  private thread: Worker | null = null
  private readonly known = new Set<string>()
  private readonly waiting = new Map<number, Waiting>()
  private lastId = 0

  constructor(private readonly o: CheckerOptions) {}

  /** What each text becomes, in their order. Throws `CheckFailed`, and what `signal` was aborted with. */
  check(rules: RulesList, what: TextsToCheck, signal?: AbortSignal): Promise<CheckedHere[]> {
    this.knows(rules)
    return this.ask<CheckedHere[]>((id) => ({ id, do: 'check', rules: rules.key, what }), signal, { list: rules.key, from: what.from })
  }

  /** The same, tried for a while where a rule hides names and they cannot be looked for now (too little memory). Null: still not. */
  async checkPatiently(rules: RulesList, what: TextsToCheck, signal?: AbortSignal): Promise<CheckedHere[] | null> {
    const until = performance.now() + (this.o.patienceMs ?? 45_000)
    for (;;) {
      const checked = await this.check(rules, what, signal)
      if (!hidesNames(rules) || !checked.some(({ gaps }) => gaps.some(({ gap }) => gap === 'names'))) return checked
      if (performance.now() > until) return null
      await Bun.sleep(this.o.againMs ?? 5_000)
      signal?.throwIfAborted()
    }
  }

  /** The rule for a file, by its path; null: none names it. */
  file(rules: RulesList, path: string): Promise<FileRule | null> {
    this.knows(rules)
    return this.ask((id) => ({ id, do: 'file', rules: rules.key, path }))
  }

  /** The signs in a text that stand for something here. */
  signsIn(text: string): Promise<string[]> {
    return this.thread && text.includes('[') ? this.ask((id) => ({ id, do: 'signs', text })) : Promise.resolve([])
  }

  /** The text with the value in the place of each sign whose value stands in `holder` already. */
  putBack(text: string, holder: string): Promise<string> {
    return this.thread && text.includes('[') ? this.ask((id) => ({ id, do: 'put_back', text, holder })) : Promise.resolve(text)
  }

  /** The signs that were given stand for nothing from now on. */
  close(): void {
    this.end('ended')
  }

  private knows(rules: RulesList): void {
    const thread = this.start()
    if (this.known.has(rules.key)) return
    // the lists of before are of rules that somebody changed since
    if (this.known.size > 50) {
      for (const key of this.known) thread.postMessage({ do: 'forget', key } satisfies Ask)
      this.known.clear()
    }
    this.known.add(rules.key)
    thread.postMessage({ do: 'rules', list: rules } satisfies Ask)
  }

  private start(): Worker {
    if (this.thread) return this.thread
    const thread = new Worker(new URL('./worker.ts', import.meta.url).href)
    this.thread = thread
    thread.unref()
    const over = (why: string) => {
      if (this.thread !== thread) return
      this.o.log?.({ result: 'thread_ended', reason: why }, 'error')
      this.end('failed')
    }
    thread.onmessage = ({ data }: MessageEvent<Answer>) => this.take(thread, data)
    thread.onerror = (event) => {
      event.preventDefault()
      over('error')
    }
    thread.addEventListener('close', () => over('closed'))
    thread.postMessage({ do: 'start', secret: this.o.secret } satisfies Ask)
    return thread
  }

  private end(why: CheckFailed['why']): void {
    const thread = this.thread
    this.thread = null
    this.known.clear()
    for (const [id, one] of this.waiting) {
      this.waiting.delete(id)
      one.stop.abort()
      one.reject(new CheckFailed(why))
    }
    thread?.terminate()
  }

  private async ask<T>(what: (id: number) => Ask, signal?: AbortSignal, of: Waiting['of'] = { list: '', from: undefined }): Promise<T> {
    signal?.throwIfAborted()
    const thread = this.start()
    const id = ++this.lastId
    const stop = new AbortController()
    let late: ReturnType<typeof setTimeout> | undefined
    // a thread that hangs looks at nothing any more; one that waits for somebody does not hang
    const waits = (isAsking: boolean): void => {
      clearTimeout(late)
      if (isAsking) return
      late = setTimeout(() => this.end('too_long'), this.o.mostMs ?? MOST_MS)
      late.unref()
    }
    const aborted = () => {
      thread.postMessage({ do: 'stop', id } satisfies Ask)
      this.waiting.get(id)?.reject(signal!.reason instanceof Error ? signal!.reason : new DOMException('aborted', 'AbortError'))
    }
    try {
      return (await new Promise<unknown>((resolve, reject) => {
        this.waiting.set(id, { resolve, reject, stop, of, waits })
        signal?.addEventListener('abort', aborted, { once: true })
        waits(false)
        thread.postMessage(what(id))
      })) as T
    } finally {
      clearTimeout(late)
      signal?.removeEventListener('abort', aborted)
      this.waiting.delete(id)
      stop.abort()
    }
  }

  private take(thread: Worker, answer: Answer): void {
    if ('call' in answer) {
      const of = this.waiting.get(answer.of)
      of?.waits(true)
      void this.answers(answer.asks, of).then((value) => {
        if (this.waiting.get(answer.of) === of) of?.waits(false)
        thread.postMessage({ do: 'said', call: answer.call, value } satisfies Ask)
      })
      return
    }
    const one = this.waiting.get(answer.id)
    if (!one) return
    if ('value' in answer) one.resolve(answer.value)
    else {
      this.o.log?.({ result: 'check_failed', reason: answer.error }, 'warn')
      one.reject(new CheckFailed('failed'))
    }
  }

  /** Never rejects: nobody who could be asked, or no answer, is an answer too. */
  private async answers(asks: Call, waiting: Waiting | undefined): Promise<unknown> {
    const away = asks.kind === 'subjects' ? null : ({ said: 'away', problem: 'nobody could be asked' } satisfies ServiceAnswer)
    if (!this.o.asks || !waiting || waiting.stop.signal.aborted) return away
    const signal = AbortSignal.any([waiting.stop.signal, AbortSignal.timeout(this.o.mostAskedMs ?? MOST_ASKED_MS)])
    const over = new Promise<null>((resolve) => { signal.addEventListener('abort', () => resolve(null), { once: true }) })
    const asked = asks.kind === 'subjects' ? this.o.asks.subjects(asks.rules, asks.text, waiting.of, signal) : this.o.asks.service(asks.rule, asks.text, waiting.of, signal)
    return (await Promise.race([asked.catch(() => null), over])) ?? away
  }
}
