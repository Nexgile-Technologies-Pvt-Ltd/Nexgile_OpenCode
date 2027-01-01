/**
 * Socket mode (CHN-3): the Runtime opens a line to Slack, and the events come over it, so that nobody has to reach the Runtime from outside.
 *
 * Slack ends each line after some hours, and says so some seconds before. A new one stands then before the old one goes, and what comes over neither
 * is sent again: Slack hears that an event has arrived only when it is written down.
 *
 * Read on 28 December 2026: https://docs.slack.dev/apis/events-api/using-socket-mode
 */
import { type Json, lineWord, objectIn, readObject, wordIn } from '../calls.ts'
import { ChannelProblem, type AtOnce, type Channel, type Read } from '../channel.ts'

const SECOND = 1000
/** From the call for a line to its first word. */
const OPENS_WITHIN_MS = 15 * SECOND
/** So often a line is asked whether it still stands: one that broke in the middle says nothing by itself. */
const ASK_MS = 15 * SECOND
const LONGEST_WAIT_MS = 30 * SECOND
/** While Slack refuses the login, only another one helps. Whoever gives one wakes the line. */
const LOGIN_WAIT_MS = 15 * SECOND
/** So long somebody waits who wants to know at once whether a line stands. */
const TELL_WITHIN_MS = 10 * SECOND

type Hears = Parameters<NonNullable<Channel['listen']>>[0]

export class SlackLine {
  /** Why no line stands now. */
  problem: ChannelProblem | null = null
  /** Somebody holds the line in this process. */
  isHeld = false
  private known: string | null = null
  private waking = new AbortController()
  private outcome = Promise.withResolvers<void>()

  constructor(
    private readonly open: () => Promise<WebSocket>,
    private readonly read: (kind: string, payload: Json) => Read,
    private readonly askMs = ASK_MS,
  ) {}

  /** Tries again at once when no line stands, and says what came of it. */
  async now(): Promise<ChannelProblem | null> {
    if (this.problem) {
      const { promise } = this.outcome
      this.waking.abort()
      await Promise.race([promise, Bun.sleep(TELL_WITHIN_MS)])
    }
    return this.problem
  }

  /** Works until `signal` is aborted. It never throws. */
  async listen(hears: Hears, signal: AbortSignal): Promise<void> {
    const lines = new Set<Promise<void>>()
    this.isHeld = true
    for (let failed = 0; !signal.aborted; ) {
      const line = await this.begin(hears, signal).catch((error: unknown) => (error instanceof ChannelProblem ? error : new ChannelProblem('away', lineWord(error))))
      if (line instanceof ChannelProblem) {
        this.say(line, hears)
        failed += 1
        // several programs that lost their lines together do not come back together
        const wait = line.code === 'login' ? LOGIN_WAIT_MS : Math.max(line.retryAfterMs ?? 0, Math.min(SECOND * 2 ** (failed - 1), LONGEST_WAIT_MS) * (0.5 + Math.random() / 2))
        await this.pause(wait, signal)
        continue
      }
      failed = 0
      this.say(null, hears)
      lines.add(line.isOver)
      void line.isOver.then(() => lines.delete(line.isOver))
      const why = await line.ends
      if (why === 'off') {
        this.say(new ChannelProblem('login', 'link_disabled'), hears)
        await this.pause(LOGIN_WAIT_MS, signal)
      }
    }
    await Promise.all(lines)
    this.isHeld = false
    this.problem = null
  }

  /** The page hears of it once, and not with every line. */
  private say(problem: ChannelProblem | null, { changed }: Hears): void {
    this.problem = problem
    this.outcome.resolve()
    this.outcome = Promise.withResolvers()
    const now = problem?.code ?? 'stands'
    if (now === this.known) return
    this.known = now
    changed()
  }

  private async pause(ms: number, signal: AbortSignal): Promise<void> {
    this.waking = new AbortController()
    await waits(ms, AbortSignal.any([signal, this.waking.signal]))
  }

  /** A line that has said its first word. `ends`: another one has to be opened. `isOver`: nothing comes over it any more. */
  private async begin({ take }: Hears, signal: AbortSignal): Promise<{ ends: Promise<'gone' | 'off'>; isOver: Promise<void> }> {
    const socket = await this.open()
    const [hello, ends, isOver] = [Promise.withResolvers<void>(), Promise.withResolvers<'gone' | 'off'>(), Promise.withResolvers<void>()]
    const working = new Set<Promise<void>>()
    let hasSaid = true
    const close = (): void => {
      clearInterval(asks)
      signal.removeEventListener('abort', leave)
      const gone = new ChannelProblem('away', 'line_gone')
      hello.reject(gone)
      ends.resolve('gone')
      void Promise.allSettled(working).then(() => isOver.resolve())
    }
    /** What is being written down at this moment is still told to Slack. */
    const leave = (): void => void Promise.allSettled(working).then(() => socket.close())
    const asks = setInterval(() => {
      if (!hasSaid) return socket.terminate()
      hasSaid = false
      if (socket.readyState === WebSocket.OPEN) socket.ping()
    }, this.askMs)
    hello.promise.catch(() => {})
    const alive = (): void => void (hasSaid = true)
    ;(socket as unknown as EventTarget).addEventListener('pong', alive)
    socket.addEventListener('close', close)
    socket.addEventListener('error', () => socket.terminate())
    signal.addEventListener('abort', leave, { once: true })
    if (signal.aborted) leave()
    socket.addEventListener('message', ({ data }: MessageEvent) => {
      alive()
      const said = readObject(typeof data === 'string' ? data : new TextDecoder().decode(data as Uint8Array))
      if (said.type === 'hello') return hello.resolve()
      if (said.type === 'disconnect') {
        ends.resolve(said.reason === 'link_disabled' ? 'off' : 'gone')
        // Slack closes it itself. One that it forgets is closed here
        setTimeout(leave, OPENS_WITHIN_MS).unref()
        return
      }
      const id = wordIn(said.envelope_id)
      if (id === '') return
      const work = this.taken(take, said).then((answer) => {
        if (answer !== undefined && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ envelope_id: id, ...(answer && { payload: readObject(answer.body) }) }))
      })
      working.add(work)
      void work.then(() => working.delete(work))
    })
    const late = setTimeout(() => socket.terminate(), OPENS_WITHIN_MS)
    try {
      await hello.promise
    } finally {
      clearTimeout(late)
    }
    return { ends: ends.promise, isOver: isOver.promise }
  }

  /** Undefined: it was not written down, so Slack hears nothing and sends it again. */
  private async taken(take: (read: Read) => Promise<AtOnce | null>, said: Json): Promise<AtOnce | null | undefined> {
    try {
      return await take(this.read(wordIn(said.type), objectIn(said.payload)))
    } catch {
      return undefined
    }
  }
}

const waits = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) return resolve()
  const done = (): void => {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})
