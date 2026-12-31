/** Stands between the command and a copy, counts the requests, and does something at one of them: before the copy has it, or after the copy has done it and before anybody hears so. */
export function between(copy: string) {
  let count = 0
  let at = 0
  let when: 'before' | 'after' = 'before'
  let act: (() => void) | null = null
  let slowMs = 0
  let isQuick = Promise.withResolvers<void>()
  const server: Bun.Server<undefined> = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 60,
    async fetch(request) {
      const isIt = act !== null && ++count === at
      if (isIt && when === 'before') {
        act!()
        await Bun.sleep(30)
      }
      if (slowMs > 0) await Promise.race([Bun.sleep(slowMs), isQuick.promise])
      const { pathname, search } = new URL(request.url)
      const headers = new Headers(request.headers)
      headers.delete('host')
      const answer = await fetch(`${copy}${pathname}${search}`, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(), redirect: 'manual' }).catch(() => null)
      // the copy hangs up without an answer, and whoever stands in between says so
      if (answer === null) return new Response(null, { status: 502 })
      // a copy says at which address of its own something is to be fetched or sent
      const isText = /json|text|xml/.test(answer.headers.get('content-type') ?? '')
      const body = isText ? (await answer.text()).replaceAll(copy, `http://127.0.0.1:${server.port}`) : await answer.arrayBuffer()
      if (isIt && when === 'after') {
        act!()
        await Bun.sleep(30)
      }
      const back = new Headers(answer.headers)
      const next = back.get('location')
      if (next !== null) back.set('location', next.replace(copy, `http://127.0.0.1:${server.port}`))
      for (const name of ['content-encoding', 'content-length', 'transfer-encoding']) back.delete(name)
      return new Response(answer.status === 204 ? null : body, { status: answer.status, headers: back })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    /** At the request with this number from now on. */
    does(what: () => void, request: number, moment: 'before' | 'after') {
      ;[count, at, when, act] = [0, request, moment, what]
    },
    rests() { act = null },
    /** Each answer takes so long from now on. With 0, those that wait go on at once too. */
    slow(ms: number) {
      slowMs = ms
      if (ms > 0) return
      isQuick.resolve()
      isQuick = Promise.withResolvers()
    },
    get count() { return count },
    stop: () => server.stop(true),
  }
}
