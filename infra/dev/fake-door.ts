/**
 * A made-up system at an address of its own. The made-up ones of a test share one server, each below a path of it, and a connection with the settings of a company names a
 * machine and a port and nothing else. So this one stands in front: what is asked here is asked there, and an address in an answer leads here again.
 */
const OF_THE_LINE = ['host', 'connection', 'content-length', 'content-encoding', 'transfer-encoding', 'accept-encoding']
const without = (headers: Headers): Headers => new Headers([...headers].filter(([name]) => !OF_THE_LINE.includes(name)))

export interface FakeDoor {
  host: string
  port: number
  url: string
  /** What was asked, such as `GET /api/now/table/incident?sysparm_limit=1`. */
  seen: string[]
  /** Nobody answers any more, until it is opened again. */
  isOpen: boolean
  /** How long each answer waits before it goes out, as if the line were long. */
  waitMs: number
  stop(): Promise<void>
}

/** `base`: where the made-up one answers, such as `http://127.0.0.1:4160/_worlds/…/acme.my.salesforce.com`. `means`: other words for a part of what is sent, such as the real name of a machine that is called by its door. */
export function openDoor(base: string, { port = 0, means = {} }: { port?: number; means?: Readonly<Record<string, string>> } = {}): FakeDoor {
  const seen: string[] = []
  const door = { isOpen: true, waitMs: 0 }
  const meant = (text: string): string => Object.entries(means).reduce((all, [said, real]) => all.replaceAll(said, real), text)
  const server = Bun.serve({
    hostname: '127.0.0.1', port,
    async fetch(request) {
      const { pathname, search, origin } = new URL(request.url)
      if (!door.isOpen) return new Response('The system is closed for its upkeep.', { status: 503 })
      seen.push(`${request.method} ${pathname}${decodeURIComponent(search)}`)
      if (door.waitMs > 0) await Bun.sleep(door.waitMs)
      const answer = await fetch(`${base}${pathname}${meant(search)}`, { method: request.method, headers: without(request.headers), body: ['GET', 'HEAD'].includes(request.method) ? undefined : meant(await request.text()), redirect: 'manual' })
      return new Response([204, 304].includes(answer.status) ? null : (await answer.text()).replaceAll(base, origin), { status: answer.status, headers: without(answer.headers) })
    },
  })
  return Object.assign(door, { host: '127.0.0.1', port: server.port!, url: `http://127.0.0.1:${server.port}`, seen, stop: () => server.stop(true) })
}
