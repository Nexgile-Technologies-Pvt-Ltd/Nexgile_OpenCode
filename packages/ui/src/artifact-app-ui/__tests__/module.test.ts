/**
 * ART-69 (#311): kit:app/nexgile-ui.mjs as the kit ships it. It loads with no document (nothing runs at
 * import, so it can load before the app's root exists), exports exactly what kit:app/nexgile-ui.d.ts
 * declares, stays within its 250 KB budget, and its types file is what `tsc` writes from the source and
 * accepts the showcase app while refusing a wrong prop.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import ts from 'typescript'
import { ARTIFACT_KIT_APP_LIBRARIES, artifactKitAppModuleOf } from '../../../../shared/src/artifacts/kit-catalog.ts'
import { BUILT_APP_MODULES, REPO, SOURCE_KIT, readSourceManifest } from '../../../../shared/src/artifacts/__tests__/kit-source.ts'
import { buildAppTypes, typesManifestEntryOf } from '../../../../../scripts/artifact-kit-app.ts'

const library = ARTIFACT_KIT_APP_LIBRARIES.ui
const built = BUILT_APP_MODULES.find(module => module.file === 'app/nexgile-ui.mjs')!
const TYPES = path.join(SOURCE_KIT, 'app', 'nexgile-ui.d.ts')
const SHOWCASE = path.join(REPO, 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'app-ui-showcase.tsx')
const HARNESS = path.join(import.meta.dir, 'harness.tsx')
// The kit's modules side by side, each bare import pointed at the module that answers it, as an app's bundle has them
const LOADED = fs.mkdtempSync(path.join(os.tmpdir(), 'nexgile-ui-load-'))

afterAll(() => fs.rmSync(LOADED, { recursive: true, force: true }))

/** The value names the types file exports. */
const declaredValues = (text: string) => [...text.matchAll(/^export declare (?:function|const) (\w+)/gm)].map(match => match[1]!).sort()

describe('kit:app/nexgile-ui.mjs (ART-69)', () => {
  it('is in the manifest with its sha256 and size, within the 250 KB budget before compression', () => {
    const entry = readSourceManifest().files.find(item => item.file === 'app/nexgile-ui.mjs')!
    expect([entry.sha256, entry.bytes, entry.builtFrom, entry.license]).toEqual([built.sha256, built.bytes.length, '@nexgile/ui', 'Apache-2.0'])
    expect(built.bytes.length).toBeLessThan(250 * 1024)
    console.log(`kit:app/nexgile-ui.mjs is ${(built.bytes.length / 1024).toFixed(1)} KB before compression`)
  })

  it('loads with no document, runs nothing, and exports what its types declare', async () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined')
    for (const one of BUILT_APP_MODULES) {
      const text = one.bytes.toString('utf8').replace(/((?:from|import)\s*)"([^"./][^"]*)"/g, (all, lead: string, name: string) => {
        const file = artifactKitAppModuleOf(name)
        return file ? `${lead}"./${path.basename(file)}"` : all
      })
      fs.writeFileSync(path.join(LOADED, path.basename(one.file)), text)
    }
    const module = (await import(path.join(LOADED, 'nexgile-ui.mjs'))) as Record<string, unknown>
    expect(Object.keys(module).sort()).toEqual(declaredValues(fs.readFileSync(TYPES, 'utf8')))
    expect(Object.keys(module)).toHaveLength(38)
  })
})

describe('kit:app/nexgile-ui.d.ts (ART-69)', () => {
  // tsc's run: 8.9 s once on the shared macOS runner (main's Tests run 48791720588)
  it('is what tsc writes from the source, pinned in the manifest', () => {
    const types = buildAppTypes(library)
    expect(fs.readFileSync(TYPES, 'utf8')).toBe(types.text)
    expect(readSourceManifest().files.find(item => item.file === 'app/nexgile-ui.d.ts') as unknown).toEqual(typesManifestEntryOf(types))
  }, 30_000)

  /** Type-checks apps that import `@nexgile/ui`, answered by the kit's types file only. */
  function check(files: Record<string, string>): string[] {
    const options: ts.CompilerOptions = {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ES2020,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      baseUrl: REPO,
      paths: { '@nexgile/ui': [TYPES] },
    }
    const host = ts.createCompilerHost(options)
    // TypeScript asks for files with forward slashes (D:/a/…/wrong-app.tsx on Windows): compare resolved paths
    const byPath = new Map(Object.entries(files).map(([name, text]) => [path.resolve(name), text]))
    const read = host.readFile.bind(host)
    host.readFile = name => byPath.get(path.resolve(name)) ?? read(name)
    const exists = host.fileExists.bind(host)
    host.fileExists = name => byPath.has(path.resolve(name)) || exists(name)
    const program = ts.createProgram(Object.keys(files), options, host)
    return ts.getPreEmitDiagnostics(program).map(item => `${item.file ? path.basename(item.file.fileName) : ''}: ${ts.flattenDiagnosticMessageText(item.messageText, '\n')}`)
  }

  it('accepts the showcase app and the test harness', () => {
    expect(check({ [SHOWCASE]: fs.readFileSync(SHOWCASE, 'utf8'), [HARNESS]: fs.readFileSync(HARNESS, 'utf8') })).toEqual([])
  }, 60_000)

  it('refuses a variant, a tone or a prop the components do not have', () => {
    const wrong = path.join(import.meta.dir, 'wrong-app.tsx')
    const problems = check({
      [wrong]: [
        `import { Badge, Button, Table } from '@nexgile/ui'`,
        `export const a = <Button variant="danger">Delete</Button>`,
        `export const b = <Badge tone="info">New</Badge>`,
        `export const c = <Table columns={[{ key: 'a', header: 'A' }]} />`,
      ].join('\n'),
    })
    expect(problems).toHaveLength(3)
    expect(problems.join('\n')).toContain('"danger"')
    expect(problems.join('\n')).toContain('"info"')
    expect(problems.join('\n')).toContain("'rows'")
  }, 60_000)
})
