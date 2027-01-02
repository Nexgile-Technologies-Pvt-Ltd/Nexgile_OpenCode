/**
 * The web build's guards (WEB-01, build/guards.ts): no desktop-only module, no development
 * runner code in a production chunk, and the bundle report. The last group runs real Vite builds
 * of the fixtures in ./fixtures, as `bun run web:build` would.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build, type Rollup } from 'vite'
import { ERROR_CODES, ROLE_ACTIONS, ROUTES } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { testFileNames, testModules } from '../test-modules'
import { ATOMS_KEPT_TEXT, bundleReport, chunksWithDevRunnerMarker, chunksWithKeptAtoms, DEV_RUNNER_MARKER_TEXT, devEndpointHostsProblem, developmentBuildProblem, findForbiddenWebModules, studioAtStart, webBuildGuards } from '../guards'

const FIXTURES = resolve(import.meta.dir, 'fixtures')

describe('findForbiddenWebModules', () => {
  test('refuses a module from apps/electron/src, naming it', () => {
    const found = findForbiddenWebModules(['/repo/apps/electron/src/main/index.ts', '/repo/packages/app-ui/src/renderer/App.tsx'])
    expect(found.map(item => item.id)).toEqual(['/repo/apps/electron/src/main/index.ts'])
    expect(found[0]!.reason).toContain('apps/electron/src')
  })

  test('reads Windows paths, plugin prefixes and queries', () => {
    expect(findForbiddenWebModules(['C:\\repo\\apps\\electron\\src\\preload\\bootstrap.ts'])).toHaveLength(1)
    expect(findForbiddenWebModules(['\0/repo/apps/electron/src/x.ts?commonjs-proxy'])).toHaveLength(1)
  })

  test('refuses every file under apps/electron/resources: the shared ones are in packages/agent-resources (FND-05)', () => {
    // The desktop's own resources; the moved folders' old paths are kept out of the tree by
    // scripts/__tests__/agent-resources-location.test.ts
    const refused = findForbiddenWebModules([
      '/repo/apps/electron/resources/tray/trayTemplate.png',
      '/repo/apps/electron/resources/office-addin/manifest.xml',
      '/repo/apps/electron/resources/icon.svg',
    ])
    expect(refused).toHaveLength(3)
    expect(refused[0]!.reason).toContain('apps/electron/resources')
    expect(findForbiddenWebModules([
      '/repo/packages/agent-resources/resources/themes/dracula.json',
      '/repo/packages/agent-resources/resources/artifact-kit/manifest.json',
    ])).toEqual([])
  })

  test('passes the shared packages', () => {
    expect(findForbiddenWebModules(['/repo/packages/shared/src/i18n/index.ts', '/repo/apps/web/src/main.tsx'])).toEqual([])
  })
})

function chunk(fileName: string, code: string, extra: Partial<Rollup.OutputChunk> = {}): Rollup.OutputChunk {
  return { type: 'chunk', fileName, code, imports: [], dynamicImports: [], moduleIds: [], isEntry: false, isDynamicEntry: false, name: fileName, ...extra } as unknown as Rollup.OutputChunk
}

describe('chunksWithDevRunnerMarker', () => {
  test('names each chunk holding the marker', () => {
    const bundle = {
      'assets/a.js': chunk('assets/a.js', `const x = "${DEV_RUNNER_MARKER_TEXT}"`),
      'assets/b.js': chunk('assets/b.js', 'const y = 1'),
      'assets/c.js.map': { type: 'asset', fileName: 'assets/c.js.map', source: `"${DEV_RUNNER_MARKER_TEXT}"` },
    } as unknown as Rollup.OutputBundle
    expect(chunksWithDevRunnerMarker(bundle)).toEqual(['assets/a.js', 'assets/c.js.map'])
  })
})

describe('chunksWithKeptAtoms', () => {
  test('names the chunks that the plugin for the development server wrote into, and not a map that only quotes it', () => {
    const line = `${ATOMS_KEPT_TEXT}=${ATOMS_KEPT_TEXT}||{cache:new Map};`
    const bundle = {
      'assets/a.js': chunk('assets/a.js', `${line}const x = 1`),
      'assets/b.js': chunk('assets/b.js', 'const y = 1'),
      'assets/c.js.map': { type: 'asset', fileName: 'assets/c.js.map', source: line },
    } as unknown as Rollup.OutputBundle
    expect(chunksWithKeptAtoms(bundle)).toEqual(['assets/a.js'])
  })
})

describe('bundleReport', () => {
  test('the shell entry and its static imports, the app group, the locale chunk loaded at start on its own line, and the app\'s locale chunk', () => {
    const bundle = {
      'assets/index.js': chunk('assets/index.js', 'entry'.repeat(10), { isEntry: true, imports: ['assets/shared.js', 'assets/locale-en-Abc123.js'], dynamicImports: ['assets/locale-en-app-Def456.js', 'assets/locale-en-specs-Ghi789.js', 'assets/locale-en-studio-Jkl012.js', 'assets/locale-en-cowork-Mno345.js', 'assets/locale-en-settings-Pqr678.js'] }),
      'assets/shared.js': chunk('assets/shared.js', 'shared'),
      'assets/locale-en-Abc123.js': chunk('assets/locale-en-Abc123.js', 'locale'.repeat(100)),
      'assets/locale-en-app-Def456.js': chunk('assets/locale-en-app-Def456.js', 'app-locale'.repeat(50), { isDynamicEntry: true }),
      'assets/locale-en-specs-Ghi789.js': chunk('assets/locale-en-specs-Ghi789.js', 'specs-locale'.repeat(10), { isDynamicEntry: true }),
      'assets/locale-en-studio-Jkl012.js': chunk('assets/locale-en-studio-Jkl012.js', 'studio-locale', { isDynamicEntry: true }),
      'assets/locale-en-cowork-Mno345.js': chunk('assets/locale-en-cowork-Mno345.js', 'security-locale', { isDynamicEntry: true }),
      'assets/locale-en-map-Stu901.js': chunk('assets/locale-en-map-Stu901.js', 'map-locale', { isDynamicEntry: true }),
      'assets/locale-en-settings-Pqr678.js': chunk('assets/locale-en-settings-Pqr678.js', 'settings-locale', { isDynamicEntry: true }),
      'assets/AppRoot.js': chunk('assets/AppRoot.js', 'app'.repeat(20), {
        isDynamicEntry: true,
        imports: ['assets/shared.js', 'assets/app-vendor.js'],
        moduleIds: ['/repo/packages/app-ui/src/renderer/AppRoot.tsx'],
      }),
      'assets/app-vendor.js': chunk('assets/app-vendor.js', 'vendor'),
      'assets/EntriesPage.js': chunk('assets/EntriesPage.js', 'list', {
        isDynamicEntry: true, imports: ['assets/shared.js', 'assets/rows.js'], dynamicImports: ['assets/open-entry.js'], moduleIds: ['/repo/apps/web/src/company-map/EntriesPage.tsx'],
      }),
      'assets/rows.js': chunk('assets/rows.js', 'rows'),
      'assets/open-entry.js': chunk('assets/open-entry.js', 'entry'.repeat(100), { isDynamicEntry: true, imports: ['assets/shared.js', 'assets/rows.js'], moduleIds: ['/repo/apps/web/src/company-map/open-entry.ts'] }),
    } as unknown as Rollup.OutputBundle
    const report = bundleReport(bundle)
    expect(report.shell.js.files).toEqual(['assets/index.js', 'assets/shared.js'])
    expect(report.shell.js.bytes).toBe(50 + 6)
    expect(report.app.js.files).toEqual(['assets/AppRoot.js', 'assets/app-vendor.js'])
    // what a list asks for later is not of its start
    expect(report.mapPages.EntriesPage!.js.files).toEqual(['assets/EntriesPage.js', 'assets/rows.js'])
    expect(report.mapPages['open-entry']!.js.files).toEqual(['assets/open-entry.js', 'assets/rows.js'])
    expect(report.mapPages.QualityPage!.js.files).toEqual([])
    expect(report.locales.files).toEqual(['assets/locale-en-Abc123.js'])
    expect(report.locales.bytes).toBe(600)
    expect(report.appLocales.files).toEqual(['assets/locale-en-app-Def456.js'])
    expect(report.appLocales.bytes).toBe(500)
    expect(report.specsLocales.files).toEqual(['assets/locale-en-specs-Ghi789.js'])
    expect(report.studioLocales.files).toEqual(['assets/locale-en-studio-Jkl012.js'])
    expect(report.coworkLocales.files).toEqual(['assets/locale-en-cowork-Mno345.js'])
    expect(report.mapLocales.files).toEqual(['assets/locale-en-map-Stu901.js'])
    expect(report.settingsLocales.files).toEqual(['assets/locale-en-settings-Pqr678.js'])
    expect(report.shell.js.gzipBytes).toBeGreaterThan(0)
  })
})

describe('studioAtStart (STU-1)', () => {
  test('no text of Studio has the name of a route: the start knows all routes, so the build would take the route for the text', () => {
    const texts = Object.keys(en).filter(key => key.startsWith('studio.'))
    expect(texts.length).toBeGreaterThan(500)
    // a text with `_` also gives the name before each of them: `studio.x.y_one` is a text of `studio.x.y`
    const names = new Set(texts.flatMap(text => [text, ...[...text.matchAll(/_/g)].map(({ index }) => text.slice(0, index))]))
    expect(Object.keys(ROUTES).filter(id => names.has(id))).toEqual([])
  })
  test('and none has the name of what a role may do: the start knows that of every role', () => {
    const texts = Object.keys(en).filter(key => key.startsWith('studio.'))
    const actions = [...new Set(Object.values(ROLE_ACTIONS).flat())].filter(action => action.startsWith('studio.'))
    expect(actions.length).toBeGreaterThan(5)
    expect(actions.filter(action => texts.some(text => text === action || text.startsWith(`${action}_`)))).toEqual([])
  })
  // the company map shows its entries with the parts of Studio's map, and its page brings their texts along (`MAP_BOUNDARIES`)
  test('no file outside of the area names a text of Studio: it would load with the app, and the build stops only then', () => {
    const texts = Object.keys(en).filter(key => key.startsWith('studio.'))
    const source = join(import.meta.dir, '..', '..', 'src')
    const outside = readdirSync(source, { recursive: true, encoding: 'utf8' }).map(name => name.replaceAll('\\', '/')).filter(name => /\.tsx?$/.test(name) && !name.startsWith('studio/') && !name.startsWith('company-map/') && !name.includes('__tests__/'))
    expect(outside.length).toBeGreaterThan(500)
    const named = outside.flatMap(name => [...readFileSync(join(source, name), 'utf8').matchAll(/(["'`])(studio\.[\w.]+)\1/g)].filter(([, , key]) => texts.some(text => text === key || text.startsWith(`${key}_`))).map(([, , key]) => `${name}: ${key}`))
    expect(named).toEqual([])
  })
  test('no refusal of platform-api is said with a text of Studio, because the start knows all refusals', () => {
    expect(Object.values(ERROR_CODES).map(({ i18nKey }) => i18nKey).filter(key => key.startsWith('studio.'))).toEqual([])
  })
  const bundle = (over: Record<string, Partial<Rollup.OutputChunk> & { code?: string }> = {}) => {
    const chunks: Record<string, Rollup.OutputChunk> = {
      'assets/index.js': chunk('assets/index.js', "t('web.titles.studio'); on('studio.enabled'); may('studio.project.view')", { isEntry: true, imports: ['assets/shared.js', 'assets/locale-en-Abc123.js'], dynamicImports: ['assets/studio.js', 'assets/locale-en-studio-Jkl012.js'], moduleIds: ['/repo/apps/web/src/main.tsx'] }),
      'assets/shared.js': chunk('assets/shared.js', 'shared'),
      'assets/locale-en-Abc123.js': chunk('assets/locale-en-Abc123.js', String.raw`JSON.parse("{\"web.titles.studio\":\"Studio\"}")`),
      'assets/studio.js': chunk('assets/studio.js', "t('studio.home.title')", { isDynamicEntry: true, moduleIds: ['/repo/apps/web/src/studio/routes.tsx'] }),
      'assets/locale-en-studio-Jkl012.js': chunk('assets/locale-en-studio-Jkl012.js', String.raw`JSON.parse("{\"studio.home.title\":\"Studio\"}")`, { isDynamicEntry: true }),
    }
    for (const [name, change] of Object.entries(over)) chunks[name] = { ...chunks[name]!, ...change }
    return chunks as unknown as Rollup.OutputBundle
  }

  test('nothing while Studio is only in its own chunks; its switch, its rights and its place in the menu are the shell\'s', () => {
    expect(studioAtStart(bundle())).toEqual([])
  })

  test('a module of Studio in a chunk of the start is named, and so is a text of Studio in the start\'s code or strings', () => {
    expect(studioAtStart(bundle({ 'assets/shared.js': { moduleIds: ['/repo/apps/web/src/studio/paths.ts'] } }))).toEqual(['/repo/apps/web/src/studio/paths.ts (in assets/shared.js)'])
    expect(studioAtStart(bundle({ 'assets/index.js': { code: 't("studio.home.title")' } }))).toEqual(['the text studio.home.title (in assets/index.js)'])
    expect(studioAtStart(bundle({ 'assets/locale-en-Abc123.js': { code: String.raw`JSON.parse("{\"studio.home.title\":\"Studio\"}")` } }))).toEqual(['the text studio.home.title (in assets/locale-en-Abc123.js)'])
    expect(studioAtStart(bundle({ 'assets/index.js': { code: 't(`studio.home.${id}`)' } }))).toEqual(['the text studio.home. (in assets/index.js)'])
    expect(studioAtStart(bundle({ 'assets/index.js': { code: "t('studio.count')" } }), ['studio.count_one', 'studio.count_other'])).toEqual(['the text studio.count (in assets/index.js)'])
    // Studio imported statically by the entry
    expect(studioAtStart(bundle({ 'assets/index.js': { imports: ['assets/studio.js'] } }))).toEqual(['/repo/apps/web/src/studio/routes.tsx (in assets/studio.js)', 'the text studio.home.title (in assets/studio.js)'])
  })
})

describe('devEndpointHostsProblem (WEB-06)', () => {
  const hosts = '127.0.0.1:4120,host.docker.internal:4120'

  test('a production or staging build with the local stack\'s model addresses is refused, naming the variable', () => {
    for (const environment of ['production', 'staging', ' Production ']) {
      const problem = devEndpointHostsProblem({ NEXGILE_ENV: environment, NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS: hosts })
      expect(problem, environment).toContain('NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS')
      expect(problem, environment).toContain('development builds only')
    }
  })

  test('a development or test build may set it, and a production build without it passes', () => {
    expect(devEndpointHostsProblem({ NEXGILE_ENV: 'development', NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS: hosts })).toBeNull()
    expect(devEndpointHostsProblem({ NEXGILE_ENV: 'test', NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS: hosts })).toBeNull()
    expect(devEndpointHostsProblem({ NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS: hosts })).toBeNull()
    expect(devEndpointHostsProblem({ NEXGILE_ENV: 'production' })).toBeNull()
    expect(devEndpointHostsProblem({ NEXGILE_ENV: 'production', NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS: '  ' })).toBeNull()
  })

  test('the staging and production build values (infra/deploy/web-env) list it empty, so their builds pass', () => {
    for (const environment of ['staging', 'production']) {
      const values = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../infra/deploy/web-env', `${environment}.json`), 'utf8')) as Record<string, string>
      expect(values.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS, environment).toBe('')
      expect(devEndpointHostsProblem({ NEXGILE_ENV: environment, ...values }), environment).toBeNull()
    }
  })
})

describe('developmentBuildProblem: the development version is built for the browser tests only', () => {
  const TESTS = { isProduction: false, mode: 'tests', outDir: '/repo/apps/web/dist-tests', environment: undefined }

  test('the build for the tests in its own folder passes, and so does every production build in `dist`', () => {
    expect(developmentBuildProblem(TESTS)).toBeNull()
    expect(developmentBuildProblem({ ...TESTS, environment: 'development' })).toBeNull()
    for (const environment of [undefined, 'development', 'staging', 'production']) expect(developmentBuildProblem({ isProduction: true, mode: 'production', outDir: '/repo/apps/web/dist', environment }), environment).toBeNull()
  })

  test('a development version in the folder that a deployment takes is refused, whatever its mode', () => {
    for (const mode of ['tests', 'production', 'development']) expect(developmentBuildProblem({ ...TESTS, mode, outDir: '/repo/apps/web/dist' }), mode).toContain('only the build for the tests may be the development version')
    expect(developmentBuildProblem({ ...TESTS, mode: 'production' })).toContain('only the build for the tests may be the development version')
  })

  test('nor is it made for staging or production', () => {
    for (const environment of ['staging', 'production']) expect(developmentBuildProblem({ ...TESTS, environment })).toContain(`may not go to ${environment}`)
  })

  test('a build for the tests without NODE_ENV=development would lack what the tests look at, and says so', () => {
    expect(developmentBuildProblem({ ...TESTS, isProduction: true })).toContain('bun run web:build:tests')
    expect(developmentBuildProblem({ ...TESTS, isProduction: true, mode: 'production' })).toContain('bun run web:build:tests')
  })
})

describe('the modules that a browser test puts into the page', () => {
  test('the entry imports each one lazily, no other file does, and each keeps an address of its own', () => {
    const { transform } = testModules() as unknown as { transform(code: string, id: string): { code: string } | null }
    const app = resolve(import.meta.dir, '../..')
    const { code } = transform('start()', join(app, 'src/main.tsx'))!
    expect(code).toStartWith('start()\n')
    const files = [...code.matchAll(/\(\) => import\("([^"]+)"\)/g)].map(([, file]) => file!)
    expect(files).toEqual([join(app, 'e2e/specs/support/sheet-with-text.tsx').replaceAll('\\', '/')])
    expect(transform('x', join(app, 'src/App.tsx'))).toBeNull()
    expect(testFileNames({ name: 'sheet-with-text' })).toBe('tests/[name].js')
    expect(testFileNames({ name: 'index' })).toBe('assets/[name]-[hash].js')
  })

  test('only in the build for the tests: not in the one that people get, and not on the development server', () => {
    const apply = testModules().apply as (config: object, env: { command: string; mode: string }) => boolean
    expect(apply({}, { command: 'build', mode: 'tests' })).toBe(true)
    for (const [command, mode] of [['build', 'production'], ['serve', 'development'], ['serve', 'tests']] as const) expect(apply({}, { command, mode }), `${command} ${mode}`).toBe(false)
  })
})

describe('webBuildGuards in a real build', () => {
  // `vite build` takes an unset NODE_ENV for "production"; bun test sets it to "test"
  const nodeEnv = process.env.NODE_ENV
  beforeEach(() => { process.env.NODE_ENV = 'production' })
  afterEach(() => { process.env.NODE_ENV = nodeEnv })

  const run = (fixture: string, { mode, outDir = 'dist', input = 'index.js' }: { mode?: string; outDir?: string; input?: string } = {}) =>
    build({
      configFile: false,
      logLevel: 'silent',
      mode,
      root: resolve(FIXTURES, fixture),
      plugins: [webBuildGuards()],
      build: { write: false, outDir, rollupOptions: { input: resolve(FIXTURES, fixture, input) } },
    }) as Promise<Rollup.RollupOutput>

  test('the build for the browser tests may hold what only a development version has, and its page says what it is', async () => {
    process.env.NODE_ENV = 'development'
    for (const fixture of ['marker', 'frame-reports']) {
      const output = await run(fixture, { mode: 'tests', outDir: 'dist-tests' })
      expect(output.output.some(item => item.type === 'chunk'), fixture).toBe(true)
      const failure = await run(fixture, { mode: 'tests' }).then(() => null, (error: Error) => error)
      expect(failure?.message, fixture).toContain('only the build for the tests may be the development version')
    }
    const pageOf = async (options: Parameters<typeof run>[1]) => String(((await run('page', { input: 'index.html', ...options })).output.find(item => item.fileName === 'index.html') as Rollup.OutputAsset).source)
    expect(await pageOf({ mode: 'tests', outDir: 'dist-tests' })).toContain('<meta name="nexgile-build" content="tests">')
    process.env.NODE_ENV = 'production'
    expect(await pageOf({})).not.toContain('nexgile-build')
    // the modules of the desktop app stay out of it, too
    process.env.NODE_ENV = 'development'
    const desktop = await run('electron-import', { mode: 'tests', outDir: 'dist-tests' }).then(() => null, (error: Error) => error)
    expect(desktop?.message).toContain('may not include')
  }, 60_000)

  test('fails with a message naming the module when a file from apps/electron/src is imported', async () => {
    const failure = await run('electron-import').then(() => null, (error: Error) => error)
    expect(failure).not.toBeNull()
    expect(failure!.message).toContain('apps/electron/src/main/renderer-load-recovery.ts')
    expect(failure!.message).toContain('may not include')
  }, 60_000)

  test('fails when the development runner marker reaches a chunk', async () => {
    const failure = await run('marker').then(() => null, (error: Error) => error)
    expect(failure?.message).toContain('development runner connection is in a production chunk')
  }, 60_000)

  test('fails when the frame reports of development builds reach a chunk (WEB-13)', async () => {
    const failure = await run('frame-reports').then(() => null, (error: Error) => error)
    expect(failure?.message).toContain('frame reports of development builds are in a production chunk')
  }, 60_000)

  test('passes the theme files and the kit manifest from packages/agent-resources and writes bundle-report.json', async () => {
    const output = await run('agent-resources')
    const report = output.output.find(item => item.fileName === 'bundle-report.json')
    expect(report?.type).toBe('asset')
    const parsed = JSON.parse(String((report as Rollup.OutputAsset).source))
    expect(parsed.shell.js.files.length).toBeGreaterThan(0)
    // The build did take both files in
    const ids = output.output.flatMap(item => (item.type === 'chunk' ? item.moduleIds : []))
    expect(ids.some(id => id.includes('/packages/agent-resources/resources/themes/'))).toBe(true)
    expect(ids.some(id => id.endsWith('/packages/agent-resources/resources/artifact-kit/manifest.json'))).toBe(true)
  }, 60_000)

  test('passes a clean module', async () => {
    const output = await run('clean')
    expect(output.output.some(item => item.fileName === 'bundle-report.json')).toBe(true)
  }, 60_000)

  test('fails a production build with NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS set, and passes it in development (WEB-06)', async () => {
    const saved = { env: process.env.NEXGILE_ENV, hosts: process.env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS }
    const runWithEnv = () => build({
      configFile: false,
      logLevel: 'silent',
      root: resolve(FIXTURES, 'clean'),
      envPrefix: 'NEXGILE_WEB_PUBLIC_',
      plugins: [webBuildGuards()],
      build: { write: false, rollupOptions: { input: resolve(FIXTURES, 'clean', 'index.js') } },
    }) as Promise<Rollup.RollupOutput>
    try {
      process.env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS = '127.0.0.1:4120,host.docker.internal:4120'
      process.env.NEXGILE_ENV = 'production'
      const failure = await runWithEnv().then(() => null, (error: Error) => error)
      expect(failure?.message).toContain('NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS is set in a production build')
      process.env.NEXGILE_ENV = 'development'
      const output = await runWithEnv()
      expect(output.output.some(item => item.fileName === 'bundle-report.json')).toBe(true)
    } finally {
      if (saved.env === undefined) delete process.env.NEXGILE_ENV
      else process.env.NEXGILE_ENV = saved.env
      if (saved.hosts === undefined) delete process.env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS
      else process.env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS = saved.hosts
    }
  }, 60_000)
})
