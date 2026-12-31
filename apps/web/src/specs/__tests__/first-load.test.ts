/**
 * What a page of Specs has to load before it shows anything: every file that its code imports, and those that these import. The text editor
 * (TipTap, ProseMirror, Yjs) and the agent's chat are a third of it all and belong to the pages with a document; one import too much brings
 * them to every page, and nobody sees it on a fast line. On a slow one (1.6 Mbit/s) it was five seconds more of "Loading…".
 *
 * When this fails, the message shows the way from the page to the file. Mostly a helper stands in the wrong file: `@nexgile/spec-editor/links`
 * and `/kinds` hold what needs no editor, and `components/on-demand.tsx` fetches a dialog or a panel when it is opened.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = join(import.meta.dir, '../../../../..')
const WEB = join(ROOT, 'apps/web/src')

const isFile = (path: string) => existsSync(path) && statSync(path).isFile()
const source = (path: string) => ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => path + end).find(isFile) ?? null

type Exports = Record<string, string | Record<string, string>>
const packages = new Map<string, { dir: string; exports: Exports } | null>()
function packageOf(name: string) {
  if (!packages.has(name)) {
    const dir = join(ROOT, 'packages', name)
    const json = join(dir, 'package.json')
    packages.set(name, existsSync(json) ? { dir, exports: (JSON.parse(readFileSync(json, 'utf8')) as { exports?: Exports }).exports ?? {} } : null)
  }
  return packages.get(name)!
}

/** The file that `from` means by `name`; the name itself for a package that is not of this repository. */
function target(from: string, name: string): string {
  if (name.startsWith('.')) return source(resolve(dirname(from), name)) ?? name
  if (!name.startsWith('@nexgile/')) return name
  const [, packageName, ...rest] = name.split('/')
  const found = packageOf(packageName!)
  if (!found) return name
  const wanted = rest.length > 0 ? `./${rest.join('/')}` : '.'
  for (const [key, value] of Object.entries(found.exports)) {
    const [start, end] = key.split('*') as [string, string?]
    const isIt = end === undefined ? key === wanted : wanted.startsWith(start) && wanted.endsWith(end)
    if (!isIt) continue
    const file = typeof value === 'string' ? value : (value.import ?? value.default ?? Object.values(value)[0]!)
    const path = source(join(found.dir, end === undefined ? file : file.replace('*', wanted.slice(start.length, wanted.length - end.length))))
    if (path) return path
  }
  return name
}

const readers = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }
const known = new Map<string, string[]>()
/** What a file imports as it is loaded: not a type, and not what an `import()` asks for later. */
function imports(file: string): string[] {
  let found = known.get(file)
  if (!found) {
    found = /^\/.*\.tsx?$/.test(file.replaceAll('\\', '/').replace(/^[A-Z]:/i, ''))
      ? readers[file.endsWith('x') ? 'tsx' : 'ts'].scanImports(readFileSync(file, 'utf8')).filter(({ kind }) => kind === 'import-statement').map(({ path }) => target(file, path))
      : []
    known.set(file, found)
  }
  return found
}

/** Every file that a page loads, each with the one that asked for it first. */
function loadedBy(page: string): Map<string, string | null> {
  const from = new Map<string, string | null>([[join(WEB, page), null]])
  for (const file of from.keys()) for (const next of imports(file)) if (!from.has(next)) from.set(next, file)
  return from
}

const EDITOR = /^(@tiptap\/|prosemirror-|yjs$|y-)/
const CHAT = /agent[\\/]chat[\\/]AskAgentPanel\.tsx$/
/** What opens over or beside a page with a press, or is a page of its own: each is as much code as the page that names it. */
const LATER = /[\\/]specs[\\/](connections[\\/]ConnectionsSheet|items[\\/]WorkItemContent|design-map[\\/]BoxSheet|pages[\\/]ProjectHomePage|releases[\\/]ReleasePage|first-steps[\\/]CodeOfSteps)\.tsx$|[\\/]settings[\\/]AiConnectionDialog\.tsx$/

/** All messages between the app and a runner, a hundred kilobytes: a page of Specs talks to the platform alone (`host/files/signed-request.ts`). */
const RUNNER = /[\\/]packages[\\/]protocol[\\/]src[\\/]index\.ts$/

/** The ways from the page to the editor, to the chat, to what opens later or to the runner's protocol; none is right. */
function waysToThem(page: string): string[] {
  const from = loadedBy(page)
  // a file or package that is not found any more would make every answer "none"
  expect(from.size).toBeGreaterThan(300)
  return [...from.keys()].filter((file) => EDITOR.test(file) || CHAT.test(file) || RUNNER.test(file) || (LATER.test(file) && file !== join(WEB, page))).slice(0, 3).map((file) => {
    const way = []
    for (let at: string | null = file; at; at = from.get(at) ?? null) way.unshift(at.startsWith(ROOT) ? relative(ROOT, at) : at)
    return way.join(' > ')
  })
}

describe('what a page of Specs loads first', () => {
  test('the reader finds the editor where it is', () => {
    expect(waysToThem('specs/editor/SpecPage.tsx')).not.toEqual([])
  })

  // the frame of every page, the first pages that people open, and the lists of the menu
  test.each([
    'specs/routes.tsx',
    'specs/pages/SpecsHomePage.tsx',
    'specs/pages/ProjectHomePage.tsx',
    'specs/pages/RequirementsPage.tsx',
    'specs/pages/AllToolsPage.tsx',
    'specs/pages/ProjectSettingsPage.tsx',
    'specs/product-docs/ProductPage.tsx',
    'specs/features/FeaturesPage.tsx',
    'specs/views/WorkItemsPage.tsx',
    'specs/plan/EpicsPage.tsx',
    'specs/design-map/MapPage.tsx',
    'specs/tests/TestCasesPage.tsx',
    'specs/tests/TestRunsPage.tsx',
    'specs/releases/ReleasesPage.tsx',
    'specs/releases/ReleaseComparePage.tsx',
    'specs/results/ResultsPage.tsx',
    'specs/knowledge/KnowledgeScreen.tsx',
    'specs/skills/SkillsPage.tsx',
    'specs/automations/AutomationsPage.tsx',
    'specs/feedback/FeedbackInboxPage.tsx',
    'specs/search/SearchPage.tsx',
  ])('%s: neither the text editor nor the agent\'s chat, nor what opens with a press, nor the runner\'s protocol', (page) => {
    expect(waysToThem(page)).toEqual([])
  })
})
