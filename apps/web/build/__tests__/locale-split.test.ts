/**
 * The web build's split of the English strings (WEB-12, build/locale-split.ts): the shell's keys load at start, the
 * shared app's with the workspace page.
 */
import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build, type Rollup } from 'vite'
import { APP_BOUNDARIES, localeSplitChunk, namedAs, shellModules, splitMessages, webLocaleSplit, type GraphModule } from '../locale-split'

const FIXTURE = resolve(import.meta.dir, 'fixtures/locale-split')

const MESSAGES = {
  'app.files_one': '{{count}} file',
  'app.files_other': '{{count}} files',
  'app.only': 'Only the app shows this',
  'model.fast': 'Fast',
  'model.slow': 'Slow',
  'web.chats_one': '{{count}} chat',
  'web.chats_other': '{{count}} chats',
  'web.title': 'The shell',
  'web.titles.settings.ai': 'AI',
}

describe('splitMessages', () => {
  test('a key the shell names as a string is the shell\'s; the rest are the app\'s, in the file\'s order', () => {
    const { shell, app } = splitMessages(MESSAGES, ["const title = t('web.title')"])
    expect(Object.keys(shell)).toEqual(['web.title'])
    expect(Object.keys(app)).toEqual(['app.files_one', 'app.files_other', 'app.only', 'model.fast', 'model.slow', 'web.chats_one', 'web.chats_other', 'web.titles.settings.ai'])
    expect(shell['web.title']).toBe('The shell')
  })

  test('a key takes its wording for a personal space with it, plural forms included (ADR 0014)', () => {
    // The code names only `web.usage`; i18next asks for `web.usage_personalSpace` itself and falls back in silence
    const messages = {
      'app.usage': 'App',
      'app.usage_personalSpace': 'App, personal',
      'web.chats_one': '{{count}} chat',
      'web.chats_other': '{{count}} chats',
      'web.chats_personalSpace_one': '{{count}} chat of yours',
      'web.chats_personalSpace_other': '{{count}} chats of yours',
      'web.usage': 'What this organisation uses',
      'web.usage_personalSpace': 'What your personal space uses',
    }
    const { shell, app } = splitMessages(messages, ["t('web.usage')", "t('web.chats', { count })"])
    expect(Object.keys(shell)).toEqual(['web.chats_one', 'web.chats_other', 'web.chats_personalSpace_one', 'web.chats_personalSpace_other', 'web.usage', 'web.usage_personalSpace'])
    expect(Object.keys(app)).toEqual(['app.usage', 'app.usage_personalSpace'])
    expect(namedAs('web.chats_personalSpace_one')).toBe('web.chats')
    expect(namedAs('web.usage_personalSpace')).toBe('web.usage')
    expect(namedAs('web.usage_personal')).toBe('web.usage_personal')
  })

  test('a plural\'s base takes its forms', () => {
    const { shell } = splitMessages(MESSAGES, ['t("web.chats", { count })'])
    expect(Object.keys(shell)).toEqual(['web.chats_one', 'web.chats_other'])
  })

  test('a template or a concatenation that starts a key takes every key under that prefix', () => {
    expect(Object.keys(splitMessages(MESSAGES, ['t(`web.titles.settings.${page}`)']).shell)).toEqual(['web.titles.settings.ai'])
    expect(Object.keys(splitMessages(MESSAGES, ["t('model.' + id)"]).shell)).toEqual(['model.fast', 'model.slow'])
    expect(Object.keys(splitMessages(MESSAGES, ['t("model." + id)']).shell)).toEqual(['model.fast', 'model.slow'])
    // A template that continues a key's own name: `web.chats${suffix}` names web.chats_one and web.chats_other
    expect(Object.keys(splitMessages(MESSAGES, ['t(`web.chats${suffix}`)']).shell)).toEqual(['web.chats_one', 'web.chats_other'])
  })

  test('a word without a dot that a concatenation continues names nothing (no key is a single word)', () => {
    expect(Object.keys(splitMessages(MESSAGES, ["'web' + id", '`model${id}`']).shell)).toEqual([])
  })

  test('code that only looks like a key (a property path, a sentence) names nothing', () => {
    const { shell } = splitMessages(MESSAGES, ['props.current.view; const note = "See the docs."; a.b.c()'])
    expect(Object.keys(shell)).toEqual([])
  })
})

describe('shellModules', () => {
  const graph = new Map<string, GraphModule>([
    ['/src/main.tsx', { importedIds: ['/src/shell.tsx'], dynamicallyImportedIds: ['/src/page.tsx'] }],
    ['/src/shell.tsx', { importedIds: [], dynamicallyImportedIds: [] }],
    ['/src/page.tsx', { importedIds: ['/repo/packages/app-ui/src/renderer/mount.tsx', '/src/shared.ts'], dynamicallyImportedIds: [] }],
    ['/src/shared.ts', { importedIds: [], dynamicallyImportedIds: [] }],
    ['/repo/packages/app-ui/src/renderer/mount.tsx', { importedIds: ['/repo/packages/app-ui/src/renderer/AppRoot.tsx', '/src/shared.ts'], dynamicallyImportedIds: [] }],
    ['/repo/packages/app-ui/src/renderer/AppRoot.tsx', { importedIds: [], dynamicallyImportedIds: [] }],
  ])

  test('static and lazy imports from the entry, up to the shared app\'s mount', () => {
    expect([...shellModules(graph, ['/src/main.tsx'])].sort()).toEqual(['/src/main.tsx', '/src/page.tsx', '/src/shared.ts', '/src/shell.tsx'])
  })

  test('the mount modules are the workspace page\'s and a creation tab\'s', () => {
    expect(APP_BOUNDARIES).toEqual(['/packages/app-ui/src/renderer/mount.tsx', '/packages/app-ui/src/renderer/artifact-web-mount.tsx'])
  })
})

describe('webLocaleSplit in a real build', () => {
  const run = () =>
    build({
      configFile: false,
      logLevel: 'silent',
      root: FIXTURE,
      plugins: [webLocaleSplit({ localeFile: resolve(FIXTURE, 'locales/en.json'), boundaries: ['/locale-split/app.js'] })],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: resolve(FIXTURE, 'index.js'), output: { manualChunks: id => localeSplitChunk(id) } },
      },
    }) as Promise<Rollup.RollupOutput>

  /** The chunk's messages: the string literal its `JSON.parse` reads (the printer picks the quotes). */
  const messagesOf = (chunk: Rollup.OutputChunk): Record<string, string> => {
    const literal = /JSON\.parse\(((["'`])(?:(?!\2)[^\\]|\\.)*\2)\)/.exec(chunk.code)?.[1]
    expect(literal, `${chunk.fileName}: ${chunk.code.slice(0, 200)}`).toBeDefined()
    return JSON.parse(runInNewContext(literal!) as string) as Record<string, string>
  }

  test('the shell\'s chunk holds the keys the shell and its lazy page name; the app\'s chunk the rest; the entry loads only the shell\'s', async () => {
    const output = await run()
    const chunks = output.output.filter((item): item is Rollup.OutputChunk => item.type === 'chunk')
    const shell = chunks.find(chunk => /^assets\/locale-en-[\w-]+\.js$/.test(chunk.fileName) && !chunk.fileName.includes('locale-en-app'))
    const app = chunks.find(chunk => chunk.fileName.includes('locale-en-app'))
    expect(shell).toBeDefined()
    expect(app).toBeDefined()
    expect(Object.keys(messagesOf(shell!))).toEqual(['model.fast', 'model.slow', 'page.title', 'web.chats_one', 'web.chats_other', 'web.title', 'web.titles.settings.ai', 'web.titles.settings.members'])
    expect(Object.keys(messagesOf(app!))).toEqual(['app.only', 'app.files_one', 'app.files_other'])
    const entry = chunks.find(chunk => chunk.isEntry)!
    expect(entry.imports).toContain(shell!.fileName)
    expect(entry.imports).not.toContain(app!.fileName)
    expect(entry.dynamicImports).toContain(app!.fileName)
    expect(chunks.some(chunk => chunk.code.includes('__NEXGILE_LOCALE'))).toBe(false)
  }, 60_000)
})
