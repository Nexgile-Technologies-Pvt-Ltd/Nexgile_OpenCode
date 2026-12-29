/** A line to the made-up services, on which a test can do something in the middle: before a request arrives there, or in its place. */
export interface Asked {
  method: string
  path: string
  body: string
}

export interface Line {
  url: string
  stop(): Promise<void>
}

/** `turn` sees each request before it arrives. What it answers comes back at once, and nobody over there hears of it. */
export function lineTo(url: string, turn: (asked: Asked) => Promise<Response | null> | Response | null): Line {
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const bytes = await request.arrayBuffer()
      const instead = await turn({ method: request.method, path: pathname, body: new TextDecoder().decode(bytes) })
      if (instead) return instead
      const answer = await fetch(`${url}${pathname}${search}`, { method: request.method, headers: request.headers, redirect: 'manual', ...(bytes.byteLength > 0 && { body: bytes }) })
      return new Response(answer.body, { status: answer.status, headers: answer.headers })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}
