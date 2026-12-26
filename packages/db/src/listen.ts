/**
 * LISTEN through one dedicated connection per process, using the `postgres` package (porsager). The package reconnects
 * on its own when the connection closes and subscribes again; `onListen` runs after each subscription so the caller
 * re-reads what it may have missed. A channel whose first subscription fails is none of the package's business any more
 * (since its version 4), so each check looks for channels that the client of now does not have.
 *
 * A listening connection asks nothing, so it would never notice that the server vanished without a word (pool.ts):
 * TCP's own check gives up after 12 minutes, and until then the instance misses every notification. So it is asked
 * every `everyMs`; when no answer comes within `silenceMs`, a new connection subscribes to every channel again.
 */
import postgres from 'postgres'
import { ANSWER_GRACE_MS, SilenceWatch } from './pool.ts'

export interface Listener {
  listen(channel: string, onPayload: (payload: string) => void, onListen?: () => void): Promise<{ unlisten(): Promise<void> }>
  close(): Promise<void>
}

/** How often the listening connection is asked for a sign of life. */
export const LISTEN_CHECK_MS = 15_000
/** No notification is sent on this channel: subscribing to it and leaving it again is the question. */
const CHECK_CHANNEL = 'nexgile_listen_check'

type Client = ReturnType<typeof postgres>
interface Subscription {
  channel: string
  onPayload: (payload: string) => void
  onListen: () => void
  handle: { unlisten: () => Promise<void> } | null
  /** The client that has the channel or is being asked for it; null once it failed there. */
  on: Client | null
}

export function createListener(url: string, options: { everyMs?: number; silenceMs?: number; onReplaced?: () => void } = {}): Listener {
  const { everyMs = LISTEN_CHECK_MS, silenceMs = ANSWER_GRACE_MS } = options
  const subscriptions = new Set<Subscription>()
  let client: Client | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const get = (): Client => (client ??= postgres(url, { max: 1, idle_timeout: 0, connect_timeout: 5, onnotice: () => {}, prepare: false }))

  async function subscribe(to: Client, sub: Subscription): Promise<void> {
    sub.on = to
    const handle = await to.listen(sub.channel, (payload) => sub.onPayload(payload), () => sub.onListen()).catch((err) => {
      if (sub.on === to) sub.on = null
      throw err
    })
    if (subscriptions.has(sub) && client === to) sub.handle = handle
    // it was given up while the answer was on its way
    else if (client === to) await handle.unlisten()
  }

  /** Subscribe to every channel that `to` does not have. One that fails (the database is away) is taken up by the next check. */
  async function takeUp(to: Client): Promise<void> {
    await Promise.all([...subscriptions].filter((sub) => sub.on !== to).map((sub) => subscribe(to, sub).catch(() => {})))
  }

  function checkLater(): void {
    if (timer || subscriptions.size === 0) return
    timer = setTimeout(() => {
      timer = null
      const asked = client
      if (asked) void check(asked).finally(checkLater)
    }, everyMs)
    timer.unref?.()
  }

  async function check(asked: Client): Promise<void> {
    const silent = Promise.withResolvers<'silent'>()
    const watch = new SilenceWatch(silenceMs, () => silent.resolve('silent'))
    watch.asked()
    const answer = asked.listen(CHECK_CHANNEL, () => {}).then((it) => it.unlisten()).then(() => 'answered' as const, () => 'failed' as const)
    const result = await Promise.race([answer, silent.promise])
    watch.stop()
    if (client !== asked) return
    if (result === 'answered') return takeUp(asked)
    client = null
    void asked.end({ timeout: 0 }).catch(() => {})
    options.onReplaced?.()
    await takeUp(get())
  }

  return {
    async listen(channel, onPayload, onListen) {
      const sub: Subscription = { channel, onPayload, onListen: () => onListen?.(), handle: null, on: null }
      subscriptions.add(sub)
      try {
        await subscribe(get(), sub)
      } catch (err) {
        subscriptions.delete(sub)
        throw err
      }
      checkLater()
      return {
        unlisten: async () => {
          if (!subscriptions.delete(sub)) return
          await sub.handle?.unlisten()
        },
      }
    },
    async close() {
      if (timer) clearTimeout(timer)
      timer = null
      subscriptions.clear()
      const last = client
      client = null
      if (last) await last.end({ timeout: 2 })
    },
  }
}
