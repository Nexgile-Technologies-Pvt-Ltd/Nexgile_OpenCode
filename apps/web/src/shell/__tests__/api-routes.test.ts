/**
 * What the first JavaScript of every page brings of platform-api's route table (WEB-12's budget): the modules that load
 * at once (`main.tsx` and what it imports statically) call no route that `SHELL_API_ROUTES` lacks, which would put a
 * second request before the first page, and none of them brings the whole table with it, nor the schemas of whole areas.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { SHELL_API_ROUTES } from '../api-routes'
import { createWebPlatformClient } from '../platform'
import { fakeFetch, meBody } from './fake-fetch'

const SRC = resolve(import.meta.dir, '../..')

/** `main.tsx` and every module of the web app it imports statically, by path in `src/`, with their code. */
function loadedAtOnce(): Map<string, string> {
  const seen = new Map<string, string>()
  const stack = [resolve(SRC, 'main.tsx')]
  while (stack.length > 0) {
    const file = stack.pop()!
    const name = relative(SRC, file).replace(/\\/g, '/')
    if (seen.has(name)) continue
    const code = readFileSync(file, 'utf8')
    seen.set(name, code)
    for (const [, source] of code.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'(\.[^']+)'/gm)) {
      const base = resolve(dirname(file), source!)
      const found = [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')].find((path) => /\.tsx?$/.test(path) && existsSync(path) && statSync(path).isFile())
      if (found?.startsWith(SRC)) stack.push(found)
    }
  }
  return seen
}

describe('the routes the shell starts with', () => {
  const modules = loadedAtOnce()

  test('every route a module of the shell calls is among them', () => {
    expect(modules.has('shell/session.ts')).toBe(true)
    const called = [...modules].flatMap(([name, code]) => [...code.matchAll(/\.(?:call|download|events|redirectUrl)\(\s*'([\w.]+)'/g)].map((match) => ({ name, id: match[1]! })))
    expect(called.map(({ id }) => id)).toContain('me.get')
    expect(called.filter(({ id }) => !Object.hasOwn(SHELL_API_ROUTES, id))).toEqual([])
  })

  test('no module of the shell brings the whole table', () => {
    const whole = [...modules].filter(([, code]) =>
      [...code.matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'@nexgile\/platform-client(?:\/routes)?'/gm)].some((match) => /\b(?:ROUTES|createPlatformClient)\b/.test(match[1]!)))
    expect(whole.map(([name]) => name)).toEqual([])
  })

  test('their schemas bring few others: one import between two areas put those of everything a requirement is connected with before every page', () => {
    const SCHEMAS = resolve(SRC, '../../../packages/platform-client/src/schemas')
    const code = new Map(readdirSync(SCHEMAS).filter((name) => name.endsWith('.ts')).map((name) => [name, readFileSync(resolve(SCHEMAS, name), 'utf8')]))
    const groups = [...modules.get('shell/api-routes.ts')!.matchAll(/\b[A-Z_]+_ROUTES\b(?=[^']*from '@nexgile\/platform-client')/g)].map(([name]) => name)
    expect(groups).toContain('GUEST_ROUTES')
    const brought = new Set<string>()
    const stack = groups.map((group) => [...code].find(([, text]) => text.includes(`export const ${group} = {`))![0])
    while (stack.length > 0) {
      const name = stack.pop()!
      if (brought.has(name)) continue
      brought.add(name)
      for (const [, found] of code.get(name)!.matchAll(/^(?:import|export)\s+(?!type\b)[^'";]*?\sfrom\s+'\.\/([\w-]+\.ts)'/gm)) stack.push(found!)
    }
    // 24 on 29 December 2026, before that 71: 85 KB (compressed) more
    expect(brought.size, [...brought].sort().join(' ')).toBeLessThanOrEqual(32)
  })

  test('the client knows them at once, and the whole table after the first call of another route', async () => {
    let loads = 0
    const { fetch } = fakeFetch(() => ({ status: 200, body: meBody() }))
    const client = createWebPlatformClient({
      fetch,
      onUnauthorized: () => undefined,
      moreRoutes: async () => {
        loads++
        return ROUTES
      },
    })
    await client.call('me.get', {})
    expect(loads).toBe(0)
    await client.call('orgs.list', {}).catch(() => undefined)
    expect(loads).toBe(1)
    expect(client.routes).toBe(ROUTES)
  })
})
