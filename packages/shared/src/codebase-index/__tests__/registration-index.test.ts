/**
 * #1111: a product of Java services whose parts are started by files alone. Spring starts the classes that
 * `spring.factories` and `….AutoConfiguration.imports` name, a driver is found by its file in `META-INF/services`, and the
 * API of the gateway stands in `.graphqls` files. The index left all of them out as unknown types, so nobody was told who
 * starts a class that no code names.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex } from '../codebase-index.ts'
import { classifyPath } from '../file-rules.ts'

let root: string
const indexes: CodebaseIndex[] = []

function write(rel: string, content: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}

const IMPORTS = 'depot-locks/src/main/resources/META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports'
const DRIVER = 'depot-store/src/main/resources/META-INF/services/java.sql.Driver'
const SCHEMA = 'gateway/src/main/resources/graphql/root.graphqls'
const FILES: Record<string, string> = {
  [IMPORTS]: '# locks\nstore.depot.locks.GateLockAutoConfiguration\n',
  'depot-core/src/main/resources/META-INF/spring.factories':
    'org.springframework.boot.env.EnvironmentPostProcessor=\\\nstore.depot.settings.VaultSettingsPostProcessor\n',
  [DRIVER]: 'store.depot.sql.ReplayingDriver\n',
  'depot-aws/src/main/resources/software/amazon/awssdk/global/handlers/execution.interceptors': 'store.depot.aws.CountingInterceptor\n',
  [SCHEMA]: 'type Query {\n  depot(name: String!): Depot\n}\n\ntype Depot {\n  name: String!\n  shelves: [Shelf!]!\n}\n',
  'depot-locks/src/main/java/store/depot/locks/GateLockAutoConfiguration.java':
    'package store.depot.locks;\n\npublic class GateLockAutoConfiguration {\n}\n',
  // a folder that is only named so, and a list that is no registration
  'docs/services/java.sql.Driver': 'notes\n',
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'registration-index-'))
  for (const [rel, content] of Object.entries(FILES)) write(rel, content)
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
})
function open() {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, tracked: true })
  indexes.push(index)
  return index
}

describe('the files that start the classes of a Java product, and the schema of its gateway', () => {
  it('says by a path alone that they are read', () => {
    const leftOut = Object.keys(FILES).filter(path => classifyPath(path, 100) !== 'indexed')
    expect(leftOut).toEqual(['docs/services/java.sql.Driver'])
    expect(classifyPath('META-INF/services/store.depot.Shelf$Finder', 100)).toBe('indexed')
    // a folder below it holds no services
    expect(classifyPath('a/META-INF/services/old/notes.xyz', 100)).toBe('unknown_type')
  })

  it('finds who starts a class that no code names', async () => {
    const index = open()
    expect((await index.search('GateLockAutoConfiguration')).hits.map(h => h.path)).toContain(IMPORTS)
    expect((await index.search('VaultSettingsPostProcessor')).hits.map(h => h.path)).toEqual(['depot-core/src/main/resources/META-INF/spring.factories'])
    expect((await index.search('ReplayingDriver')).hits.map(h => h.path)).toEqual([DRIVER])
    expect((await index.search('CountingInterceptor')).hits).toHaveLength(1)
  })

  it('finds a type of the gateway by its name', async () => {
    const hit = (await open().search('Depot shelves')).hits.find(h => h.path === SCHEMA)
    expect(hit?.symbols).toContain('Depot')
  })
})
