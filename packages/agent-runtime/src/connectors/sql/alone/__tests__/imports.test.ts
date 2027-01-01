/**
 * WIS-4: the server of Nexgile asks the databases of its organisations with the code of the Runtime, and its image has only a part of that. Whatever
 * `alone/` reaches has to be in the image, and every package that it loads has to be one that the server has.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../../../../../../..')
const RUNTIME = 'packages/agent-runtime'
const image = readFileSync(join(ROOT, 'infra/Dockerfile.api'), 'utf8')
const inImage = [...image.matchAll(new RegExp(`^COPY (${RUNTIME}/src/\\S+) (\\S+)$`, 'gm'))].map(([, from, to]) => ({ from: from!, to: to! }))
const dependenciesOf = (name: string) => Object.keys((JSON.parse(readFileSync(join(ROOT, name, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {})

/** What an account would need that is the machine itself. A connection of an organisation is never one (apps/platform-api/src/data-connections/place.ts). */
const NEVER_LOADED = new Set(['@aws-sdk/client-secrets-manager'])

const code = new Bun.Transpiler({ loader: 'ts' })
const files = new Set<string>()
const packages = new Set<string>()
const go = (file: string): void => {
  const name = relative(ROOT, file).replaceAll('\\', '/')
  if (files.has(name)) return
  files.add(name)
  const text = readFileSync(file, 'utf8')
  for (const [, path] of text.matchAll(/new URL\('(\.[^']+)', import\.meta\.url\)/g)) files.add(relative(ROOT, resolve(dirname(file), path!)).replaceAll('\\', '/'))
  for (const { path } of code.scanImports(text)) {
    if (path.startsWith('.')) go(resolve(dirname(file), path))
    else if (path.startsWith('@nexgile/')) go(Bun.resolveSync(path, dirname(file)))
    else if (!path.startsWith('node:') && !path.startsWith('bun')) packages.add(path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/'))
  }
}
go(join(ROOT, RUNTIME, 'src/connectors/sql/alone/index.ts'))

describe('the databases without the rest of the Runtime', () => {
  test('follows what a program loads: the drivers, and what signs in', () => {
    for (const file of ['postgres.ts', 'sqlserver.ts', 'warehouse/snowflake.ts', 'warehouse/redshift-access.ts']) expect(files).toContain(`${RUNTIME}/src/connectors/sql/${file}`)
    for (const name of ['pg', 'tedious']) expect(packages).toContain(name)
  })

  test('each file is in the image of the server, at its place', () => {
    for (const { from, to } of inImage) expect(to).toBe(from)
    expect([...files].filter((file) => file.startsWith(`${RUNTIME}/`) && !inImage.some(({ from }) => file.startsWith(`${from}/`)))).toEqual([])
  })

  test('needs no store, no engine, no gateway and no driver of another database, and no package that the server does not have', () => {
    for (const path of ['store/index.ts', 'engine/', 'gateway/', 'agent-step/', 'connectors/index.ts', 'connectors/sql/documents/', 'connectors/sql/oracle.ts', 'connectors/sql/mysql.ts', 'connectors/sql/systems.ts']) {
      expect([...files].filter((file) => file.startsWith(`${RUNTIME}/src/${path}`))).toEqual([])
    }
    const api = dependenciesOf('apps/platform-api')
    const brought = new Set([...api, ...api.filter((name) => name.startsWith('@nexgile/')).flatMap((name) => dependenciesOf(`packages/${name.slice('@nexgile/'.length)}`))])
    expect([...packages].filter((name) => !brought.has(name) && !NEVER_LOADED.has(name))).toEqual([])
    const ours = new Set([...files].map((file) => file.split('/').slice(0, 2).join('/')).filter((folder) => folder !== RUNTIME))
    expect([...ours].filter((folder) => !brought.has(`@nexgile/${folder.split('/')[1]}`))).toEqual([])
  })
})
