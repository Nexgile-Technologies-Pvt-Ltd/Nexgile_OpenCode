/**
 * What the first JavaScript of every page brings of platform-api's route table (WEB-12's budget): the modules that load
 * at once (`main.tsx` and what it imports statically) call no route that `SHELL_API_ROUTES` lacks, which would put a
 * second request before the first page, and none of them brings the whole table with it, nor the schemas of whole areas.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { COMPANY_SOURCE_ROUTES, GUEST_ROUTES, NOTIFICATION_ROUTES, ROUTES, SKILLS_LIBRARY_ROUTES, SPECS_MENU_ROUTES } from '@nexgile/platform-client'
import { COMPANY_MAP_AREA_ROUTES } from '@nexgile/platform-client/company-map-routes'
import { STUDIO_PROGRESS_ROUTES } from '@nexgile/platform-client/schemas/studio-progress'
import { STUDIO_AREA_ROUTES } from '@nexgile/platform-client/studio-routes'
import '../../company-map/watched/tasks'
import { SHELL_API_ROUTES } from '../api-routes'
import { addRouteParts, createWebPlatformClient } from '../platform'
import { fakeFetch, meBody } from './fake-fetch'

const SRC = resolve(import.meta.dir, '../..')

/** A module (`main.tsx` for what loads at once) and every module of the web app it imports statically, by path in `src/`, with their code. */
function loadedWith(entry: string): Map<string, string> {
  const seen = new Map<string, string>()
  const stack = [resolve(SRC, entry)]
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

const SCHEMAS = resolve(SRC, '../../../packages/platform-client/src/schemas')
const code = new Map(readdirSync(SCHEMAS).filter((name) => name.endsWith('.ts')).map((name) => [name, readFileSync(resolve(SCHEMAS, name), 'utf8')]))
/** These files of schemas and those that they import. */
function withTheirs(files: readonly string[]): Set<string> {
  const brought = new Set<string>()
  const stack = [...files]
  while (stack.length > 0) {
    const name = stack.pop()!
    if (brought.has(name)) continue
    brought.add(name)
    for (const [, found] of code.get(name)!.matchAll(/^(?:import|export)\s+(?!type\b)[^'";]*?\sfrom\s+'\.\/([\w-]+\.ts)'/gm)) stack.push(found!)
  }
  return brought
}

describe('the routes the shell starts with', () => {
  const modules = loadedWith('main.tsx')

  test('every route a module of the shell calls is among them', () => {
    expect(modules.has('shell/session.ts')).toBe(true)
    const called = [...modules].flatMap(([name, code]) => [...code.matchAll(/\.(?:call|download|events|redirectUrl)\(\s*'([\w.]+)'/g)].map((match) => ({ name, id: match[1]! })))
    expect(called.map(({ id }) => id)).toContain('me.get')
    expect(called.filter(({ id }) => !Object.hasOwn(SHELL_API_ROUTES, id))).toEqual([])
  })

  // The bell is in the header of every page. An old check of one page of the settings brought all with it until 29 December 2026.
  for (const entry of ['main.tsx', 'notifications/NotificationBell.tsx', 'studio/routes.tsx', 'studio/project/ProjectPage.tsx', 'studio/ontology/MapView.tsx']) {
    test(`${entry} does not bring the whole table: making its schemas takes nearly half a second`, () => {
      const loaded = loadedWith(entry)
      expect(loaded.size).toBeGreaterThan(20)
      const whole = [...loaded].filter(([, code]) =>
        [...code.matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'@nexgile\/platform-client(?:\/routes)?'/gm)].some((match) => /\b(?:ROUTES|createPlatformClient)\b/.test(match[1]!)))
      expect(whole.map(([name]) => name)).toEqual([])
    })
  }

  test('and no other file of the app does: the account and the page Git waited half a second for it, to see whether a route is there that every version has', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((name) => name.replace(/\\/g, '/')).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__/'))
    const named = files.filter((name) => {
      const text = readFileSync(resolve(SRC, name), 'utf8')
      const values = [...text.matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'@nexgile\/platform-client(?:\/routes)?'/gm)].flatMap((match) => match[1]!.split(',').map((one) => one.trim()))
      return values.some((one) => /^(?:ROUTES|createPlatformClient)\b/.test(one)) || /^import\s+(?!type\b)\*\s+as\s+\w+\s+from\s+'@nexgile\/platform-client'/m.test(text)
    })
    expect(named).toEqual([])
    expect(files.filter((name) => readFileSync(resolve(SRC, name), 'utf8').includes("'@nexgile/platform-client/routes'"))).toEqual(['shell/all-routes.ts'])
  })

  test('no page of a project waits for the list of all ready connections, which has 800 KB and grows with each of them', () => {
    for (const entry of ['studio/routes.tsx', 'studio/project/ProjectPage.tsx', 'studio/ontology/MapView.tsx', 'studio/code/check-worker.ts', 'studio/as-file/reading-worker.ts']) {
      const listed = [...loadedWith(entry)].filter(([, code]) => /^import\s+(?!type\b)[^'";]*\sfrom\s+'@nexgile\/agent-connectors\/(?:catalogue|all)'/m.test(code))
      expect(listed.map(([name]) => name), entry).toEqual([])
    }
  })

  test('the one window that finds an action has the list of all ready connections, and it comes when somebody opens it: the systems by name have 22 of its 810 KB', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((name) => name.replace(/\\/g, '/')).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__/'))
    const bringing = (source: string) => files.filter((name) => new RegExp(`^import\\s+(?!type\\b)(?!\\{(?:\\s*type [^,}]*,?)*\\})[^'";]*\\sfrom\\s+'${source}'`, 'm').test(readFileSync(resolve(SRC, name), 'utf8')))
    expect(bringing('@nexgile/agent-connectors/(?:catalogue|all)')).toEqual(['studio/ready/ReadyDialog.tsx'])
    expect(bringing('[./]*/ReadyDialog')).toEqual([])
  })

  test('Studio starts without the checker of its projects: 1.8 MB, which one small function brought before every page', () => {
    const brought = [...loadedWith('studio/routes.tsx')].flatMap(([name, text]) => [...text.matchAll(/^import\s+(?!type\b)[^'";]*\sfrom\s+'@nexgile\/agent-spec(?:\/([\w-]+))?'/gm)].map(([, part = 'all of it']) => `${part} in ${name}`))
    // the marks around a word that somebody wrote, the beginning of a text, and nothing that reads a file
    expect(brought.filter((one) => !/^(?:signs|cut) in /.test(one))).toEqual([])
    expect(brought).not.toEqual([])
  })

  test('a note shows its text without the templates of Specs, which bring a reader of YAML: 240 KB to count the bytes of a drawing', () => {
    const brought = [...loadedWith('studio/notes/NoteText.tsx')].flatMap(([, text]) => [...text.matchAll(/^import\s+(?!type\b)[^'";]*\sfrom\s+'(@nexgile\/spec-[^']+)'/gm)].map(([, source]) => source))
    expect(brought).toContain('@nexgile/spec-editor/utf8-length')
    expect(brought.filter((one) => /^@nexgile\/spec-(?:editor(?:\/kinds)?|model(?:\/project-docs)?)$/.test(one!))).toEqual([])
  })

  test('their schemas bring few others: one import between two areas put those of everything a requirement is connected with before every page', () => {
    const groups = [...modules.get('shell/api-routes.ts')!.matchAll(/\b[A-Z_]+_ROUTES\b(?=[^']*from '@nexgile\/platform-client')/g)].map(([name]) => name)
    expect(groups).toContain('GUEST_ORGS_ROUTES')
    const brought = withTheirs(groups.map((group) => [...code].find(([, text]) => text.includes(`export const ${group} = {`))![0]))
    // 18 on 30 December 2026: 7 KB (compressed) less than the 24 of the day before, and 92 less than the 71 before that
    expect(brought.size, [...brought].sort().join(' ')).toBeLessThanOrEqual(24)
  })

  test('the bell brings hardly more: it is on every page, and builds addresses and lines of the inbox', () => {
    const files = new Set<string>()
    for (const [, text] of loadedWith('notifications/NotificationBell.tsx'))
      for (const [, names] of text.matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'@nexgile\/platform-client[^']*'/gm))
        for (const name of names!.split(',').map((one) => one.trim()).filter((one) => one !== '' && !one.startsWith('type '))) {
          const file = [...code].find(([, schema]) => new RegExp(`^export (?:const|function) ${name.split(' as ')[0]}\\b`, 'm').test(schema))?.[0]
          if (file) files.add(file)
        }
    expect(files).toContain('names-in-addresses.ts')
    const brought = withTheirs([...files])
    // 28 on 29 December 2026, before that all of nearly 300
    expect(brought.size, [...brought].sort().join(' ')).toBeLessThanOrEqual(36)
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

  test('an area that says where its routes are has them loaded alone, and the whole table for one that is not there', async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    let loads = 0
    addRouteParts({ 'legal.versions.': async () => { loads++; return SPECS_MENU_ROUTES } })
    const call = (id: string) => client.call(id as 'me.get', {} as never).catch(() => undefined)
    await Promise.all([call('legal.versions.one'), call('legal.versions.two')])
    expect(loads).toBe(1)
    // neither was in it, so the whole table came; it holds what the part brought
    expect(Object.keys(client.routes)).toHaveLength(Object.keys(ROUTES).length)
    expect(client.routes['specs.projects.menuCounts']).toBe(SPECS_MENU_ROUTES['specs.projects.menuCounts'])
  })

  test('a part whose beginning is longer stands before one that was there: a page of Studio loads one file and not all of Studio', async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    addRouteParts({ 'studio.progress.': async () => STUDIO_PROGRESS_ROUTES })
    const [id] = Object.keys(STUDIO_PROGRESS_ROUTES).filter((one) => one.startsWith('studio.progress.'))
    await client.call(id as 'me.get', {} as never).catch(() => undefined)
    expect(Object.keys(client.routes).toSorted()).toEqual([...new Set([...Object.keys(SHELL_API_ROUTES), ...Object.keys(STUDIO_PROGRESS_ROUTES)])].toSorted())
  })

  test('no page of the company map asks for a route that only the whole table has: its schemas hold the browser for a quarter of a second', async () => {
    const files = readdirSync(join(SRC, 'company-map'), { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__'))
    const ids = new Set(files.flatMap((name) => [...readFileSync(join(SRC, 'company-map', name), 'utf8').matchAll(/\.(?:call|download)\(\s*'([\w.]+)'/g)].map((match) => match[1]!)))
    expect(ids).toContain('data.list')
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    for (const id of ids) {
      await client.call(id as 'me.get', {} as never).catch(() => undefined)
      expect(Object.hasOwn(client.routes, id), id).toBe(true)
      expect(Object.hasOwn(client.routes, 'orgs.create'), `${id} loads the whole table`).toBe(false)
    }
  })

  test('the questions of the bell load their routes alone', async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    await client.call('me.notifications.unreadCount', { query: {} } as never).catch(() => undefined)
    await client.call('me.notificationPreferences.get', {} as never).catch(() => undefined)
    expect(Object.keys(client.routes).toSorted()).toEqual([...new Set([...Object.keys(SHELL_API_ROUTES), ...Object.keys(NOTIFICATION_ROUTES)])].toSorted())
    expect(Object.keys(ROUTES).filter((id) => id.startsWith('me.notification') && !Object.hasOwn(NOTIFICATION_ROUTES, id))).toEqual([])
  })

  test('the pages of the skill library load their routes alone: their file is not among the schemas, where the parts of Specs are looked up', async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    await client.call('skills.library.list', { params: { orgId: '0' }, query: {} } as never).catch(() => undefined)
    expect(Object.keys(client.routes).toSorted()).toEqual([...new Set([...Object.keys(SHELL_API_ROUTES), ...Object.keys(SKILLS_LIBRARY_ROUTES)])].toSorted())
    expect(Object.keys(ROUTES).filter((id) => id.startsWith('skills.library.') && !Object.hasOwn(SKILLS_LIBRARY_ROUTES, id))).toEqual([])
  })

  test('the sources of the company map load their routes alone: each of its pages names them', async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    await client.call('companySources.list', { params: { orgId: '0' }, query: {} } as never).catch(() => undefined)
    expect(Object.keys(client.routes).toSorted()).toEqual([...new Set([...Object.keys(SHELL_API_ROUTES), ...Object.keys(COMPANY_SOURCE_ROUTES)])].toSorted())
    expect(Object.keys(ROUTES).filter((id) => id.startsWith('companySources.') && !Object.hasOwn(COMPANY_SOURCE_ROUTES, id))).toEqual([])
  })

  test("a guest's page loads the routes of guests alone: the shell itself asks only for a guest's organisations", async () => {
    expect(Object.keys(SHELL_API_ROUTES).filter((id) => /guest/.test(id))).toEqual(['guest.orgs'])
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    await client.call('guest.documents.list', { params: { orgId: 'org' } } as never).catch(() => undefined)
    await client.call('guest.invitations.lookup', { body: { token: 'x' } } as never).catch(() => undefined)
    expect(Object.keys(client.routes).toSorted()).toEqual([...new Set([...Object.keys(SHELL_API_ROUTES), ...Object.keys(GUEST_ROUTES)])].toSorted())
  })

  test("a call of Studio loads Studio's routes alone: the schemas of all of them hold each page back for nearly half a second", async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    await client.call('studio.projects.list', { params: { orgId: 'org' } } as never).catch(() => undefined)
    await client.call('studioLink.now' as never, {} as never).catch(() => undefined)
    const known = Object.keys(client.routes)
    expect(known).toEqual(expect.arrayContaining(Object.keys(STUDIO_AREA_ROUTES)))
    expect(known.filter((id) => id.startsWith('specs.') && !Object.hasOwn(SHELL_API_ROUTES, id))).toEqual([])
    // each route by those names is among them, so no page of Studio loads the others for one of its own
    expect(Object.keys(ROUTES).filter((id) => /^studio(Link)?\./.test(id) && !Object.hasOwn(STUDIO_AREA_ROUTES, id))).toEqual([])
    await client.call('orgs.list', {}).catch(() => undefined)
    expect(client.routes).toBe(ROUTES)
  })

  test('the schemas of Studio bring hardly any of Specs: the questions of its assistant once brought half of them, before each page of Studio', () => {
    const own = [...readFileSync(resolve(SCHEMAS, '../studio-routes.ts'), 'utf8').matchAll(/ from '\.\/schemas\/([\w-]+\.ts)'/g)].map(([, name]) => name!)
    expect(own.length).toBeGreaterThan(50)
    const others = [...withTheirs(own)].filter((name) => !name.startsWith('studio')).sort()
    // 13 on 1 January 2027, and 76 the day before: of 2.2 MB nobody needed 1.1
    expect(others.length, others.join(' ')).toBeLessThanOrEqual(18)
    expect(others.filter((name) => name.startsWith('specs')), 'what both need stands in a small file of its own').toEqual(['specs-agent-questions.ts', 'specs-agent-readiness.ts', 'specs-taken.ts'])
  })

  test("a call of the company map loads the map's routes alone", async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }))
    const client = createWebPlatformClient({ fetch, onUnauthorized: () => undefined })
    await client.call('companyMap.ask.start', { params: { orgId: 'org' } } as never).catch(() => undefined)
    expect(Object.keys(client.routes).toSorted()).toEqual([...new Set([...Object.keys(SHELL_API_ROUTES), ...Object.keys(COMPANY_MAP_AREA_ROUTES)])].toSorted())
    // whoever gives the map another route writes it into company-map-routes.ts
    expect(Object.keys(ROUTES).filter((id) => id.startsWith('companyMap') && !Object.hasOwn(COMPANY_MAP_AREA_ROUTES, id))).toEqual([])
  })

  test('a page of the company map that loads all routes is known by name', async () => {
    const root = join(import.meta.dir, '../../company-map')
    const others: string[] = []
    for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan(root)) {
      if (file.includes('__tests__')) continue
      const known = (id: string) => Object.hasOwn(SHELL_API_ROUTES, id) || Object.hasOwn(COMPANY_MAP_AREA_ROUTES, id) || Object.hasOwn(COMPANY_SOURCE_ROUTES, id) || Object.hasOwn(STUDIO_AREA_ROUTES, id)
      for (const [, id] of (await Bun.file(join(root, file)).text()).matchAll(/\.(?:call|download)\('([\w.]+)'/g)) if (!known(id!)) others.push(`${file.replaceAll('\\', '/')} ${id}`)
    }
    expect(others.toSorted()).toEqual([
      'quality/QuestionDialog.tsx data.pages', 'sources/SourceRows.tsx data.list', 'sources/SourceRows.tsx data.update',
      // each of them comes with a part of its own: the routes of the data, and those that watched/tasks.ts names
      'watched/Tells.tsx data.places', 'watched/WatchForm.tsx tasks.triggers.add', 'watched/WatchForm.tsx tasks.triggers.remove', 'watched/tasks.ts tasks.list', 'watched/tasks.ts workspaces.list',
    ])
  })
})
