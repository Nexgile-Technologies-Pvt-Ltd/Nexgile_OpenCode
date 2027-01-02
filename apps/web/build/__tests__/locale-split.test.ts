/**
 * The web build's split of the English strings (WEB-12, build/locale-split.ts): the shell's keys load at start, the
 * Specs area's with its page, the shared app's with the workspace page.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { Glob } from 'bun'
import { build, type Plugin, type Rollup } from 'vite'
import { namedAs } from '../../../../scripts/build/keys-in-code'
import { APP_BOUNDARIES, localeSplitChunk, COWORK_BOUNDARIES, LISTS_OF_AREAS, MAP_BOUNDARIES, SETTINGS_BOUNDARIES, SPECS_BOUNDARIES, STUDIO_BOUNDARIES, shellModules, splitMessages, studioTextsNobodyNames, textsBuiltUnseen, webLocaleSplit, type GraphModule } from '../locale-split'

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
  test('a text that is data comes with the area that its key names, and with the shared app', () => {
    const messages = { 'builtIn.a-recipe-1': 'A recipe', 'builtIn.cowork.a-right-2': 'A right', 'builtIn.settings.a-plan-3': 'A plan', 'builtIn.settings.a-plan-3_personalSpace': 'Your plan' }
    const { shell, app, settings, cowork, map, specs, studio } = splitMessages(messages, [], [])
    expect([shell, map, specs, studio]).toEqual([{}, {}, {}, {}])
    expect(Object.values(settings)).toEqual(['A plan', 'Your plan'])
    expect(Object.values(cowork)).toEqual(['A right'])
    expect(app).toEqual(messages)
  })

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

  test('the Specs area\'s keys are its own: the app keeps those it names too, and every one that is not `specs.*`', () => {
    const messages = { 'common.save': 'Save', 'specs.a': 'A', 'specs.b_one': '{{count}} b', 'specs.b_other': '{{count}} b', 'specs.shared': 'Both', 'specs.unnamed': 'By nobody', 'web.title': 'The shell' }
    const parts = splitMessages(messages, ["t('web.title')"], ["t('web.title'); t('common.save'); t('specs.a'); t('specs.b', { count }); t('specs.shared')"], ["t('specs.shared')"])
    expect(Object.keys(parts.shell)).toEqual(['web.title'])
    expect(Object.keys(parts.specs)).toEqual(['common.save', 'specs.a', 'specs.b_one', 'specs.b_other', 'specs.shared'])
    expect(Object.keys(parts.app)).toEqual(['common.save', 'specs.shared', 'specs.unnamed'])
  })

  test('Studio\'s keys are a set of their own, beside the Specs area\'s; a key that both name is in both', () => {
    const messages = { 'common.save': 'Save', 'specs.a': 'A', 'studio.a': 'S', 'studio.both': 'Both', 'studio.app': 'App', 'studio.unnamed': 'By nobody', 'web.title': 'The shell' }
    const parts = splitMessages(messages, ["t('web.title')"], ["t('specs.a'); t('studio.both')"], ["t('studio.app')"], ["t('common.save'); t('studio.a'); t('studio.both'); t('studio.app')"])
    expect(Object.keys(parts.shell)).toEqual(['web.title'])
    expect(Object.keys(parts.studio)).toEqual(['common.save', 'studio.a', 'studio.both', 'studio.app'])
    expect(Object.keys(parts.specs)).toEqual(['specs.a', 'studio.both'])
    expect(Object.keys(parts.app)).toEqual(['common.save', 'studio.app', 'studio.unnamed'])
  })

  test('the late pages of Cowork have a set of their own; the app keeps of it only what it names', () => {
    const messages = { 'common.save': 'Save', 'web.security.a': 'A', 'web.security.kept': 'Kept', 'web.title': 'The shell', 'web.titles.security': 'Security' }
    const parts = splitMessages(messages, ["t('web.title'); t('web.titles.security')"], [], ["t('web.security.kept')"], [], ["t('web.title'); t('common.save'); t('web.security.a'); t('web.security.kept')"])
    expect(Object.keys(parts.shell)).toEqual(['web.title', 'web.titles.security'])
    expect(Object.keys(parts.cowork)).toEqual(['common.save', 'web.security.a', 'web.security.kept'])
    expect(Object.keys(parts.app)).toEqual(['common.save', 'web.security.kept'])
  })

  test('the settings and the account have a set of their own; the app keeps of it only what it names', () => {
    const messages = { 'common.save': 'Save', 'web.account.a': 'A', 'web.settings.a': 'A', 'web.settings.kept': 'Kept', 'web.settings.shell': 'Shell', 'web.settings.unnamed': 'By nobody' }
    const parts = splitMessages(messages, ["t('web.settings.shell')"], [], ["t('web.settings.kept')"], [], [], ["t('common.save'); t('web.account.a'); t('web.settings.a'); t('web.settings.kept'); t('web.settings.shell')"])
    expect(Object.keys(parts.shell)).toEqual(['web.settings.shell'])
    expect(Object.keys(parts.settings)).toEqual(['common.save', 'web.account.a', 'web.settings.a', 'web.settings.kept'])
    expect(Object.keys(parts.app)).toEqual(['common.save', 'web.settings.kept', 'web.settings.unnamed'])
  })

  test('a text of Studio that no module names is said, so that no page shows its key', () => {
    const messages = { 'specs.unnamed': 'By nobody', 'studio.a': 'A', 'studio.did.one': 'One', 'studio.did.two_other': 'Two', 'studio.who.title': 'Title' }
    expect(studioTextsNobodyNames(messages, ["t('studio.a')", 't(`studio.did.${what}`)', "const words = 'studio'; t(`${words}.who.title`)"])).toEqual(['studio.who.title'])
    expect(studioTextsNobodyNames(messages, ["t('studio.a')", "'studio.did.' + what", "t('studio.who.title')"])).toEqual([])
  })

  test('a text that only platform-api writes, as DYNAMIC_KEYS says, is nothing that a page misses', () => {
    const messages = { 'studio.registry.csv.name': 'Name', 'studio.registry.nobody': 'Nobody', 'studio.registry.nobodyElse': 'Nobody else' }
    expect(studioTextsNobodyNames(messages, [])).toEqual(['studio.registry.nobodyElse'])
  })

  test('a text whose key a module puts together with its beginning in a constant is said; one that a template begins with is not', () => {
    const messages = { 'specs.agent.chat.helpers.line.begins': 'It begins', 'specs.agent.chat.helpers.state.done': 'done', 'specs.typo': 'Not in DYNAMIC_KEYS' }
    expect(textsBuiltUnseen(messages, ["const KEY = 'specs.agent.chat.helpers'; t(`${KEY}.line.begins`); t(`specs.agent.chat.helpers.state.${state}`)"])).toEqual(['specs.agent.chat.helpers.line.begins'])
    expect(textsBuiltUnseen(messages, ["t('specs.agent.chat.helpers.line.begins'); t(`specs.agent.chat.helpers.state.${state}`)"])).toEqual([])
    // the page that puts it together is written, and no other page opens it yet
    const asked: string[] = []
    expect(textsBuiltUnseen(messages, [], (file) => { asked.push(file); return false })).toEqual([])
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.filter((file) => !file.startsWith('apps/web/'))).toEqual([])
  })

  // every one of them: a busy machine takes longer than Bun's 5 s
  test('no page of this app has a text that its strings would miss at first', async () => {
    const messages = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
    const src = resolve(import.meta.dir, '../../src')
    const codes = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)].filter((file) => !/__tests__|\.test\./.test(file)).map((file) => readFileSync(resolve(src, file), 'utf8'))
    expect(textsBuiltUnseen(messages, codes)).toEqual([])
  }, 60_000)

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

  test('the Specs area is a boundary too, and a module it shares with another page is the shell\'s', () => {
    const withSpecs = new Map<string, GraphModule>([
      ['/repo/apps/web/src/main.tsx', { importedIds: [], dynamicallyImportedIds: ['/repo/apps/web/src/specs/routes.tsx', '/repo/apps/web/src/account.tsx'] }],
      ['/repo/apps/web/src/account.tsx', { importedIds: ['/repo/apps/web/src/specs/deputies.tsx'], dynamicallyImportedIds: [] }],
      ['/repo/apps/web/src/specs/routes.tsx', { importedIds: ['/repo/apps/web/src/specs/deputies.tsx', '/repo/apps/web/src/specs/home.tsx'], dynamicallyImportedIds: [] }],
      ['/repo/apps/web/src/specs/deputies.tsx', { importedIds: [], dynamicallyImportedIds: [] }],
      ['/repo/apps/web/src/specs/home.tsx', { importedIds: [], dynamicallyImportedIds: [] }],
    ])
    expect([...shellModules(withSpecs, ['/repo/apps/web/src/main.tsx'])].sort()).toEqual(['/repo/apps/web/src/account.tsx', '/repo/apps/web/src/main.tsx', '/repo/apps/web/src/specs/deputies.tsx'])
    expect(SPECS_BOUNDARIES).toContain('/apps/web/src/specs/routes.tsx')
    expect(STUDIO_BOUNDARIES).toEqual(['/apps/web/src/studio/routes.tsx', '/apps/web/src/studio/project/ProjectPage.tsx', '/apps/web/src/studio/parts/PartsPage.tsx', '/apps/web/src/studio/mail-designs/DesignsPage.tsx'])
    const withStudio = new Map<string, GraphModule>([
      ['/repo/apps/web/src/main.tsx', { importedIds: [], dynamicallyImportedIds: ['/repo/apps/web/src/studio/routes.tsx'] }],
      ['/repo/apps/web/src/studio/routes.tsx', { importedIds: ['/repo/apps/web/src/studio/home.tsx'], dynamicallyImportedIds: [] }],
      ['/repo/apps/web/src/studio/home.tsx', { importedIds: [], dynamicallyImportedIds: [] }],
    ])
    expect([...shellModules(withStudio, ['/repo/apps/web/src/main.tsx'])]).toEqual(['/repo/apps/web/src/main.tsx'])
  })

  test('every page of the Specs area that stands at another address is a boundary and is loaded with the area\'s strings, nowhere without them', () => {
    const src = resolve(import.meta.dir, '../../src')
    const pageOf = (file: string, path: string) => `/apps/web/src/${relative(src, resolve(dirname(file), path)).replaceAll('\\', '/')}`
    const boundary = (page: string) => SPECS_BOUNDARIES.find(one => one === `${page}.tsx` || one === `${page}.ts`)
    const together = new Set<string>()
    const without: string[] = []
    for (const name of new Glob('**/*.{ts,tsx}').scanSync({ cwd: src })) {
      if (name.includes('__tests__')) continue
      const file = resolve(src, name)
      const code = readFileSync(file, 'utf8')
      const loads = [...code.matchAll(/withSpecsStrings\(i18n, \(\) => import\('([^']+)'\)\)/g)].map(match => match[1]!)
      for (const path of loads) together.add(boundary(pageOf(file, path)) ?? `${pageOf(file, path)} is not in SPECS_BOUNDARIES`)
      // what is loaded with the area's strings has them for the pages it loads itself
      if (boundary(`/apps/web/src/${name.replaceAll('\\', '/').replace(/\.tsx?$/, '')}`)) continue
      // `import type`, `typeof import(…)` and a test's import do not load a page
      const others = [...code.replace(/withSpecsStrings\(i18n, \(\) => import\('[^']+'\)\)/g, '').matchAll(/(?:(?<!typeof )import\(|^import (?!type )[^'\n]* from )'(\.[^']+)'/gm)]
      without.push(...others.map(match => pageOf(file, match[1]!)).filter(page => boundary(page)).map(page => `${name} loads ${page}`))
    }
    expect([...together].sort()).toEqual([...SPECS_BOUNDARIES].sort())
    expect(without).toEqual([])
  })

  test('the page of a project and the pages of Studio among the settings are boundaries and are loaded with the strings of Studio', () => {
    const [routes, project, ...pages] = STUDIO_BOUNDARIES
    expect(routes).toBe('/apps/web/src/studio/routes.tsx')
    expect(project).toBe('/apps/web/src/studio/project/ProjectPage.tsx')
    expect(readFileSync(resolve(import.meta.dir, '../../src/shell/routes.tsx'), 'utf8')).toContain("withStudioStrings(i18n, () => import('../studio/project/ProjectPage'))")
    const settings = readFileSync(resolve(import.meta.dir, '../../src/settings/pages/index.ts'), 'utf8')
    const loads = [...settings.matchAll(/withStudioStrings\(i18n, \(\) => import\('\.\.\/\.\.([^']+)'\)\)/g)].map(match => `/apps/web/src${match[1]}.tsx`)
    expect(loads).toEqual(pages)
    expect([...settings.matchAll(/import\('\.\.\/\.\.\/studio\//g)]).toHaveLength(loads.length)
  })

  test('the settings and the account are loaded with their strings, and every page among the settings that no other area has is a boundary', () => {
    const src = resolve(import.meta.dir, '../../src')
    const loaded = (code: string, from: string, wrapped: RegExp) => [...code.matchAll(wrapped)].map(match => `/apps/web/src/${relative(src, resolve(src, from, match[1]!)).replaceAll('\\', '/')}.tsx`)
    const routes = readFileSync(resolve(src, 'shell/routes.tsx'), 'utf8')
    const pages = readFileSync(resolve(src, 'settings/pages/index.ts'), 'utf8')
    // What a workspace shows of the rules that hold there is loaded by its host (CTL-6)
    const rules = readFileSync(resolve(src, 'rule-sets/host-rules.tsx'), 'utf8')
    // … and what of a page is kept in code, with the question before it is changed (CLI-10)
    const kept = ['KeptInCode.tsx', 'ask.ts'].map((file) => readFileSync(resolve(src, 'settings/kept-in-code', file), 'utf8')).join('\n')
    const withStrings = /withSettingsStrings\(i18n, \(\) => import\('([^']+)'\)\)/g
    expect([...loaded(routes, 'shell', withStrings), ...loaded(rules, 'rule-sets', withStrings), ...loaded(kept, 'settings/kept-in-code', withStrings), ...loaded(pages, 'settings/pages', /load: \(\) => import\('([^']+)'\)/g)].sort())
      .toEqual([...SETTINGS_BOUNDARIES].sort())
  })

  test('Security, the searches, the wikis, the pull requests, chat programs, the databases, the card of Share, the panel of the editor and what a workspace shows of a person\'s own sign-ins are loaded with their strings, and no other page of the shell loads a module of them or names a text of them', () => {
    const src = resolve(import.meta.dir, '../../src')
    const routes = readFileSync(resolve(src, 'shell/routes.tsx'), 'utf8')
    // The card of Share is loaded by its button (SHW-2)
    const share = readFileSync(resolve(src, 'cloud/previews/ShareApp.tsx'), 'utf8').replace("import('./", "import('../cloud/previews/")
    // … and the question of a chat that goes on at the person's computer by its host (CLI-6)
    const toComputer = readFileSync(resolve(src, 'cloud/chat-moves/host-computer.tsx'), 'utf8').replace("import('./", "import('../cloud/chat-moves/")
    // … the panel of the editor by the page of the workspace (SHW-6)
    const editor = readFileSync(resolve(src, 'cloud/web-editor/BesideEditor.tsx'), 'utf8').replace("import('./", "import('../cloud/web-editor/")
    // … and these by the card in a chat and by the page of a source (CTL-7)
    const signIns = readFileSync(resolve(src, 'cloud/source-sign-ins/host-source-sign-ins.tsx'), 'utf8').replaceAll("import('./", "import('../cloud/source-sign-ins/")
    // … the panel of Share beside a chat, and who reads along, by the page of the workspace (SHW-4)
    const chatShares = readFileSync(resolve(src, 'cloud/shared/host-chat-shares.tsx'), 'utf8').replaceAll("import('./", "import('../cloud/shared/")
    // … and the person's own computers in the list of a chat's sources (CLI-7)
    const computers = readFileSync(resolve(src, 'cloud/computers/host-computers.tsx'), 'utf8').replaceAll("import('./", "import('../cloud/computers/")
    // … and how the editor of the person's own computer gets there (CLI-4)
    const ownEditor = readFileSync(resolve(src, 'cloud/tunnels/OnYourComputerQuestion.tsx'), 'utf8').replace("import('./", "import('../cloud/tunnels/")
    // … and its tour with the line that tells of it, by the page of Cowork (LST-6)
    const tours = readFileSync(resolve(src, 'cloud/tours/index.tsx'), 'utf8').replaceAll("import('./", "import('../cloud/tours/")
    // … and what starts a task besides the clock, by the page of the task (AUT-1): a tenth of what every page loaded first
    const starts = readFileSync(resolve(src, 'cloud/tasks/host-task-starts.tsx'), 'utf8').replaceAll("import('./", "import('../cloud/tasks/")
    // The databases that a chat can ask are a page among the settings (WIS-4)
    const settings = readFileSync(resolve(src, 'settings/pages/index.ts'), 'utf8').replaceAll("import('../../", "import('../")
    // … and their panel, the buttons of an answer and a kept page in a text are loaded by the workspace that opens them (WIS-5)
    const databases = readFileSync(resolve(src, 'cloud/data/host-databases.tsx'), 'utf8').replaceAll("import('./", "import('../cloud/data/")
    const loads = [...`${routes}${settings}${databases}${share}${toComputer}${editor}${signIns}${chatShares}${computers}${ownEditor}${tours}${starts}`.matchAll(/withCoworkStrings\(i18n, \(\) => import\('\.\.([^']+)'\)/g)].map(match => `/apps/web/src${match[1]}.tsx`)
    expect(loads).toEqual([...COWORK_BOUNDARIES])
    // The company map shows answers too (USE-10): its set holds every text that its own modules reach, so these as well, down to a page of Cowork from the list
    const ofMap = [...new Glob('company-map/**/*.{ts,tsx}').scanSync({ cwd: src })].filter((name) => !name.includes('__tests__')).flatMap((name) => [...readFileSync(resolve(src, name), 'utf8').replace(/withCoworkStrings\(i18n, \(\) => import\('[^']+'\)\)/g, '').matchAll(/(?:^import (?!type )[^'\n]* from |(?<!typeof )import\()'(\.[^']*)'/gm)].map(([, path]) => `/apps/web/src${resolve('/', dirname(name), path!)}.tsx`))
    expect(ofMap.filter((path) => COWORK_BOUNDARIES.includes(path))).toEqual([])
    const others = [...new Glob('**/*.{ts,tsx}').scanSync({ cwd: src })].map(name => name.replaceAll('\\', '/')).filter(name => !/^(?:company-map|cloud\/(?:security|searches|public-code|wiki|pull-requests|chat-programs|data))\//.test(name) && !name.includes('__tests__'))
    const wrong = others.filter((name) => {
      const code = readFileSync(resolve(src, name), 'utf8').replace(/withCoworkStrings\(i18n, \(\) => import\('[^']+'\)\)/g, '')
      return /['"`]web\.(?:security|searches|publicCode|wiki|pullRequests|chatPrograms|data)\./.test(code) || /(?:^import (?!type )[^'\n]* from |(?<!typeof )import\()'[^']*cloud\/(?:security|searches|public-code|wiki|pull-requests|chat-programs|data)\//m.test(code)
    })
    expect(wrong).toEqual([])
  })

  test('the company map is loaded with its texts, and no other page of the web app names one of them or loads a module of it', () => {
    const src = resolve(import.meta.dir, '../../src')
    const routes = readFileSync(resolve(src, 'shell/routes.tsx'), 'utf8')
    // the quick chat shows an answer of it (USE-10)
    const chat = readFileSync(resolve(src, 'cloud/agents/DirectChat.tsx'), 'utf8').replaceAll("import('../../", "import('../")
    // … and a chat of Cowork shows what of it a number rests on (USE-1)
    const fromTheMap = readFileSync(resolve(src, 'cloud/data/from-the-map.ts'), 'utf8').replaceAll("import('../../", "import('../")
    // … and an answer that somebody kept says with which version of it it was worked out (CMP-7)
    const kept = readFileSync(resolve(src, 'cloud/data/KeptPage.tsx'), 'utf8').replaceAll("import('../../", "import('../")
    // … and each answer about data can be called wrong (DRF-5)
    const isWrong = readFileSync(resolve(src, 'cloud/data/this-is-wrong.tsx'), 'utf8').replaceAll("import('../../", "import('../")
    // … and the pages of a note and of a term, whose text can stand in it (CMP-6)
    const beside = readFileSync(resolve(src, 'shell/on-company-map.tsx'), 'utf8')
    expect([...`${routes}${chat}${fromTheMap}${kept}${beside}${isWrong}`.matchAll(/withMapStrings\(i18n, \(\) => import\('\.\.([^']+)'\)/g)].map(([, path]) => `/apps/web/src${path}${existsSync(resolve(src, `.${path}.ts`)) ? '.ts' : '.tsx'}`)).toEqual([...MAP_BOUNDARIES])
    // what the shell asks for the map before its page is there says nothing to anybody (#2516)
    const AHEAD = '../company-map/entries-ahead'
    const says = [resolve(src, 'shell', `${AHEAD}.ts`)]
    for (const file of says) for (const [, path] of readFileSync(file, 'utf8').matchAll(/^import (?!type )[^'\n]* from '(\.[^']*)'/gm)) {
      const found = ['.ts', '.tsx'].map(end => `${resolve(dirname(file), path!)}${end}`).find(existsSync)!
      if (/\/company-map\//.test(found) && !says.includes(found)) says.push(found)
    }
    expect(says.length).toBeGreaterThan(5)
    expect(says.filter(file => /\bt\(\s*['"`]companyMap\./.test(readFileSync(file, 'utf8')))).toEqual([])
    const wrong = [...new Glob('**/*.{ts,tsx}').scanSync({ cwd: src })].map(name => name.replaceAll('\\', '/')).filter(name => !/^(?:company-map|dev)\//.test(name) && !name.includes('__tests__')).filter((name) => {
      // the name of a route is no text: a page of the settings may ask one
      const code = readFileSync(resolve(src, name), 'utf8').replace(/withMapStrings\(i18n, \(\) => import\('[^']+'\)\)/g, '').replace(/platform\.call\('companyMap\.\w+'/g, '').replace(`import('${AHEAD}')`, '')
      // … which is not the folder of Studio for what a project takes from it (CMP-5): that one has its texts from Studio
      const modules = [...code.matchAll(/(?:^import (?!type )[^'\n]* from |(?<!typeof )import\()'([^']*)'/gm)].map(([, path]) => path!.startsWith('.') ? resolve('/', dirname(name), path!) : `/${path}`)
      return /['"`]companyMap\./.test(code) || modules.some(path => /(?:^|\/)company-map\//.test(path) && !path.startsWith('/studio/company-map/'))
    })
    expect(wrong).toEqual([])
  })

  test('what a token may do is said by the areas alone, so that its texts need not be there at the start', async () => {
    const src = resolve(import.meta.dir, '../../src')
    const readers: string[] = []
    for await (const file of new Glob('**/*.{ts,tsx}').scan(src)) if (!/__(?:tests|fixtures)__/.test(file) && /\bAPI_TOKEN_SCOPES\b/.test(readFileSync(join(src, file), 'utf8'))) readers.push(file.replaceAll('\\', '/'))
    expect(LISTS_OF_AREAS).toEqual(['/packages/platform-client/src/schemas/api-tokens.ts'])
    expect(readers.length).toBeGreaterThan(0)
    expect(readers.filter((file) => !/^(?:account|settings|specs|studio)\//.test(file))).toEqual([])
  })

  test('the mount modules are the workspace page\'s and a creation tab\'s', () => {
    expect(APP_BOUNDARIES).toEqual(['/packages/app-ui/src/renderer/mount.tsx', '/packages/app-ui/src/renderer/artifact-web-mount.tsx'])
  })
})

describe('webLocaleSplit in a real build', () => {
  const run = (localeFile = resolve(FIXTURE, 'locales/en.json'), change = (plugin: Plugin) => plugin) =>
    build({
      configFile: false,
      logLevel: 'silent',
      root: FIXTURE,
      plugins: [change(webLocaleSplit({ localeFile, boundaries: ['/locale-split/app.js'], specsBoundaries: ['/locale-split/specs.js'], studioBoundaries: ['/locale-split/studio.js'], coworkBoundaries: ['/locale-split/security.js'], mapBoundaries: ['/locale-split/map.js'], settingsBoundaries: ['/locale-split/settings.js'], listsOfAreas: ['/locale-split/list.js'] }))],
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
    const shell = chunks.find(chunk => /^assets\/locale-en-[\w-]+\.js$/.test(chunk.fileName) && !/locale-en-(?:app|specs|studio|cowork|map|settings)-/.test(chunk.fileName))
    const specs = chunks.find(chunk => chunk.fileName.includes('locale-en-specs'))
    const studio = chunks.find(chunk => chunk.fileName.includes('locale-en-studio'))
    const security = chunks.find(chunk => chunk.fileName.includes('locale-en-cowork'))
    const map = chunks.find(chunk => chunk.fileName.includes('locale-en-map'))
    const settings = chunks.find(chunk => chunk.fileName.includes('locale-en-settings'))
    const app = chunks.find(chunk => chunk.fileName.includes('locale-en-app'))
    expect(shell).toBeDefined()
    expect(app).toBeDefined()
    expect(Object.keys(messagesOf(shell!))).toEqual(['model.fast', 'model.slow', 'page.title', 'web.chats_one', 'web.chats_other', 'web.title', 'web.titles.settings.ai', 'web.titles.settings.members'])
    expect(Object.keys(messagesOf(specs!))).toEqual(['specs.area', 'specs.both'])
    expect(Object.keys(messagesOf(app!))).toEqual(['app.only', 'app.files_one', 'app.files_other', 'specs.both'])
    expect(Object.keys(messagesOf(studio!))).toEqual(['studio.area'])
    expect(Object.keys(messagesOf(security!))).toEqual(['web.security.area'])
    expect(Object.keys(messagesOf(map!))).toEqual(['companyMap.area'])
    expect(Object.keys(messagesOf(settings!))).toEqual(['web.list.a', 'web.settings.area'])
    const entry = chunks.find(chunk => chunk.isEntry)!
    expect(entry.imports).toContain(shell!.fileName)
    for (const later of [specs!, studio!, security!, map!, settings!, app!]) {
      expect(entry.imports).not.toContain(later.fileName)
      expect(entry.dynamicImports).toContain(later.fileName)
    }
    expect(chunks.some(chunk => chunk.code.includes('__NEXGILE_LOCALE'))).toBe(false)
  }, 60_000)

  test('a text that no module names ends the build, and the whole application is read for it once, not at each chunk of texts', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'locale-split-'))
    const localeFile = join(folder, 'en.json')
    writeFileSync(localeFile, JSON.stringify({ ...JSON.parse(readFileSync(resolve(FIXTURE, 'locales/en.json'), 'utf8')), 'studio.nobody': 'Nobody' }))
    let read = 0
    const counted = (plugin: Plugin): Plugin => {
      const renderChunk = plugin.renderChunk as (this: object, ...args: unknown[]) => unknown
      return Object.assign(plugin, {
        renderChunk(this: Rollup.PluginContext, ...args: unknown[]) {
          const context = Object.assign(Object.create(this) as Rollup.PluginContext, { getModuleIds: () => (read++, this.getModuleIds()), getModuleInfo: this.getModuleInfo.bind(this), error: this.error.bind(this) })
          return renderChunk.apply(context, args)
        },
      })
    }
    try {
      await expect(run(localeFile, counted)).rejects.toThrow('No module names these texts')
      expect(read).toBe(1)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }, 60_000)
})
