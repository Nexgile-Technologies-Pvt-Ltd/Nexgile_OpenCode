import { Refused, wrongInput } from './refused.ts'

export interface Asked {
  request: Request
  url: URL
  params: Record<string, string>
}
export type Handler = (asked: Asked) => Promise<unknown> | unknown

interface Route {
  method: string
  parts: string[]
  handler: Handler
}

/** The routes of one service. What a handler returns is the answer in JSON, unless it is a Response already. */
export class Router {
  private readonly routes: Route[] = []

  on(method: string, path: string, handler: Handler): this {
    this.routes.push({ method, parts: path.split('/').filter(Boolean), handler })
    return this
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const parts = url.pathname.split('/').filter(Boolean)
    for (const route of this.routes) {
      const params = route.method === request.method ? matched(route.parts, parts) : null
      if (!params) continue
      try {
        const answer = await route.handler({ request, url, params })
        return answer instanceof Response ? answer : Response.json(answer ?? null)
      } catch (error) {
        if (error instanceof Refused) return Response.json({ code: error.code, message: error.message }, { status: error.status })
        console.error(error)
        return Response.json({ code: 'broken', message: 'Something went wrong on our side. Please try again.' }, { status: 500 })
      }
    }
    return Response.json({ code: 'no_such_page', message: 'There is nothing here.' }, { status: 404 })
  }
}

function matched(pattern: readonly string[], parts: readonly string[]): Record<string, string> | null {
  if (pattern.length !== parts.length) return null
  const params: Record<string, string> = {}
  for (const [i, wanted] of pattern.entries()) {
    if (wanted.startsWith(':')) params[wanted.slice(1)] = decodeURIComponent(parts[i]!)
    else if (wanted !== parts[i]) return null
  }
  return params
}

export async function bodyOf<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T
  } catch {
    throw wrongInput('The request holds no readable data.')
  }
}
