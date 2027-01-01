/**
 * How the made-up document systems tell an address that something was changed (KNW-7, #2161): SharePoint with subscriptions (`fake-graph-notices.ts`), Google Drive with channels
 * (`fake-google-notices.ts`). Nothing goes out by itself: whoever serves the fakes says with `post.arrives` how an address is reached.
 */
export interface FakeNotice {
  url: string
  headers: Record<string, string>
  body: string
}
export interface NoticeAnswer {
  status: number
  /** The `content-type`. */
  type: string
  body: string
}
/** Null: nobody answers there. */
export type Arrives = (notice: FakeNotice) => Promise<NoticeAnswer | null>

/** Both systems send again what an address did not take, "for up to 4 hours" or with longer and longer pauses. A test says when. */
export class NoticePost {
  /** Nobody is there until somebody says so. */
  arrives: Arrives = () => Promise.resolve(null)
  /** So many of the next ones get lost, as when the system had a disturbance. */
  lose = 0
  /** What was not taken and comes again. */
  readonly waiting: FakeNotice[] = []
  /** The last 2,000 that were sent, with what came back (0: nobody answered). */
  readonly sent: Array<FakeNotice & { status: number }> = []
  private readonly underWay = new Set<Promise<void>>()

  /** The answer to a question that the system waits for. */
  async ask(notice: FakeNotice): Promise<NoticeAnswer | null> {
    const answer = await this.arrives(notice).catch(() => null)
    this.sent.push({ ...notice, status: answer?.status ?? 0 })
    if (this.sent.length > 2_000) this.sent.shift()
    return answer
  }
  send(notice: FakeNotice): void {
    if (this.lose > 0) return void this.lose--
    const way = this.ask(notice).then((answer) => {
      if (answer === null || answer.status === 429 || answer.status >= 500) this.waiting.push(notice)
    }).finally(() => this.underWay.delete(way))
    this.underWay.add(way)
  }
  /** Sends what was not taken once more. */
  again(): void {
    for (const notice of this.waiting.splice(0)) this.send(notice)
  }
  /** Until nothing is under way. */
  async settled(): Promise<void> {
    while (this.underWay.size > 0) await Promise.all(this.underWay)
  }
}

/** Whether a system takes this address: https, or this machine, which only a test has. */
export const isTakenAddress = (address: unknown): address is string => {
  const url = typeof address === 'string' ? URL.parse(address) : null
  return url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))
}
