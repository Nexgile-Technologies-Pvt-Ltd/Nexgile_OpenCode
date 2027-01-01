/**
 * `bun run connection:prove index|model|cloud-check` (RDY-4), the real program at a terminal, against our copies. What a database does stands in
 * `kinds-database.integration.ts`, because it needs one.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { CompanyIndexSchema, companyIndexProblem, type StoreName } from '../../../packages/agent-runtime/src/connectors/company-index/index.ts'
import { SqlSettingsSchema, settingsProblem } from '../../../packages/agent-runtime/src/connectors/sql/index.ts'
import type { Tried } from '../../../packages/agent-runtime/src/proof/index.ts'
import { certificateFor, newAuthority } from '../../../infra/dev/authority.ts'
import { startQdrant } from '../../../infra/dev/fake-indexes/index.ts'
import { goodModel } from '../../../packages/agent-runtime/src/proof/__tests__/to-prove/models.ts'
import { startVendors } from '../../../packages/agent-runtime/src/testing/vendors.ts'
import { EXAMPLES as CHECKS } from '../kinds/cloud-checks.ts'
import { EXAMPLES as DATABASES } from '../kinds/databases.ts'
import { systemsOf } from '../kinds/command.ts'
import { exampleOfIndex } from '../kinds/indexes.ts'
import { EXAMPLES as MODELS } from '../kinds/models.ts'
import { programs, type Running } from './program.ts'

// each of them starts programs
setDefaultTimeout(60_000)

const its = programs()
const files = join(its.folder, 'files')
/** A repository with the two files that a check writes into. */
const repository = join(its.folder, 'repository')
const [LIST, GUIDE] = [join(repository, 'packages/agent-runtime/src/proof/tried.json'), join(repository, 'docs/agents/check-a-connection.md')]
const tried = (): Tried[] => JSON.parse(readFileSync(LIST, 'utf8')) as Tried[]
beforeAll(() => {
  for (const folder of [files, join(LIST, '..'), join(GUIDE, '..')]) mkdirSync(folder, { recursive: true })
  writeFileSync(LIST, '[]\n')
  writeFileSync(GUIDE, 'Before.\n\n<!-- tried -->\n<!-- end of tried -->\n\nAfter.\n')
})
afterAll(() => its.remove())
const start = (args: readonly string[], env?: Record<string, string>): Running => its.start([...args, '--repository', repository], env)
const written = (name: string, text: string): string => {
  const file = join(files, name)
  writeFileSync(file, text)
  return file
}
const everything = (): string => readdirSync(its.folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && one.parentPath !== files).map((one) => readFileSync(join(one.parentPath, one.name), 'utf8')).join('\n')

describe('the words of the command', () => {
  test('a kind without a system says which there are', async () => {
    for (const kind of ['database', 'index', 'model', 'cloud-check'] as const) {
      const one = start([kind])
      expect(await one.ended).toBe(0)
      for (const system of systemsOf(kind)) expect(one.read()).toContain(`  ${system}`)
    }
  })
  test.each([
    [['index', 'nowhere'], 'There is no index "nowhere"'], [['model', 'anthropic', 'another'], 'Checks a database, an index'], [['model', 'anthropic', '--key', 'abc'], '--key'],
    [['model', 'anthropic'], 'key: { env: ANTHROPIC_API_KEY }'], [['index', 'qdrant'], 'store its settings'], [['cloud-check', 'model-armor'], 'template: agents'], [['database', 'snowflake'], 'role: NEXGILE_READER'],
    [['index', 'azure-ai-search', '--program'], 'no program that runs on a machine'], [['model', 'anthropic', '--script'], 'Only a database with SQL has a script'], [['database', 'mongodb', '--script'], 'name a second login'],
  ])('%p: it does not begin, and says what is missing', async (args, words) => {
    const one = start(args)
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain(words === 'store its settings' ? 'as they stand in the settings file of the Runtime' : words)
  })
  test.each([
    ['is not there', null, 'cannot be read (ENOENT)'], ['is no YAML', 'key: [', 'is no YAML'], ['holds a word alone', 'word-that-nobody-may-see', 'has to hold names with a value each'],
    ['is for another one', 'store: weaviate', 'it is for weaviate, and not for qdrant'], ['has a mistake', 'url: ftp://example.test\nsign_in: key\nuse: write', 'In '],
  ])('a file that %s', async (_, text, words) => {
    const one = start(['index', 'qdrant', '--settings', text === null ? join(files, 'nobody') : written('wrong.yaml', text)])
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain(words)
    expect(one.read()).not.toContain('word-that-nobody-may-see')
  })
  test('each example is one that the Runtime takes', () => {
    for (const [system, text] of Object.entries(DATABASES)) expect([system, settingsProblem({ system, ...parse(text) }), SqlSettingsSchema.safeParse({ system, ...parse(text) }).success]).toEqual([system, null, true])
    for (const store of systemsOf('index')) {
      const given = { store, base: 'check', ...parse(exampleOfIndex(store as StoreName)) }
      expect([store, companyIndexProblem(given), CompanyIndexSchema.safeParse(given).success]).toEqual([store, null, true])
    }
    expect(Object.keys(MODELS).toSorted()).toEqual(systemsOf('model').toSorted())
    expect(Object.keys(CHECKS).toSorted()).toEqual(systemsOf('cloud-check').toSorted())
  })
})

describe('against our copies, without a question', () => {
  test.each([['index', 'weaviate'], ['index', 'neptune'], ...systemsOf('model').map((one) => ['model', one]), ...systemsOf('cloud-check').map((one) => ['cloud-check', one])] as Array<[string, string]>)('%s %s runs through', async (kind, system) => {
    const one = start([kind, system, '--made-up'])
    expect([await one.ended, one.read()]).toEqual([0, expect.stringContaining('0 refused, 0 not as they should be')])
    expect(tried().find((line) => line.kind === kind && line.system === system)).toMatchObject({ with: 'made_up', on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })
    expect(its.files('.md').some((text) => text.includes('a made-up copy'))).toBe(true)
  }, 60_000)
  test('the guide has a line for each one, and what stands around the table stays', () => {
    const guide = readFileSync(GUIDE, 'utf8')
    expect(guide).toStartWith('Before.\n\n<!-- tried -->\n| What | Kind |')
    expect(guide).toEndWith('|\n<!-- end of tried -->\n\nAfter.\n')
    const lines = guide.split('\n').filter((line) => line.startsWith('| ')).slice(1)
    expect(lines).toHaveLength(systemsOf('database').length + systemsOf('index').length + systemsOf('model').length + systemsOf('cloud-check').length)
    expect(lines.filter((line) => line.includes('nothing yet'))).toHaveLength(lines.length - tried().length)
    expect(guide).toMatch(/\| Weaviate \| index \| a made-up copy \| /)
  })
})

describe('with settings and a secret, as with a real account', () => {
  const SECRET = 'a-word-that-nobody-may-see'
  test('an index: it says where it is and begins with its name, and what it has made is gone', async () => {
    const store = await startQdrant({ key: SECRET })
    try {
      const args = ['index', 'qdrant', '--numbers', '16', '--settings', written('index.yaml', `url: ${store.url}\nsign_in: key\nuse: write\n`)]
      const other = start(args)
      await other.says('is not shown')
      other.type(SECRET)
      await other.says('Then type its name')
      other.type('another place')
      expect(await other.ended).toBe(2)
      expect(other.read()).toContain('So it does not begin. Nothing was changed.')

      const one = start(args)
      await one.says('is not shown')
      one.type(SECRET)
      await one.says('makes an index of its own there')
      await one.says('Then type its name')
      one.type(/This is "(.*)" of Qdrant/.exec(one.read())![1]!)
      expect([await one.ended, one.read()]).toEqual([0, expect.stringContaining('It made 1 thing and took 1 away again.')])
      expect(tried().find((line) => line.system === 'qdrant')).toMatchObject({ kind: 'index', with: 'real_account' })
      expect(one.read()).not.toContain(SECRET)
      expect(everything()).not.toContain(SECRET)
      expect(its.journals()).toEqual([])
    } finally {
      await store.close()
    }
  }, 60_000)
  test('a store with a certificate of the own authority of a company: without it the check says so, and with "--certificate" it goes on', async () => {
    const authority = newAuthority('The authority of a company')
    const store = await startQdrant({ key: SECRET })
    const inFront = Bun.serve({
      port: 0, hostname: '127.0.0.1', tls: certificateFor(authority, ['localhost'], ['127.0.0.1']),
      fetch: (request) => { const { pathname, search } = new URL(request.url); return fetch(`${store.url}${pathname}${search}`, { method: request.method, headers: request.headers, body: request.body }) },
    })
    try {
      const settings = written('own.yaml', `url: https://127.0.0.1:${inFront.port}\nsign_in: key\nuse: write\n`)
      const args = ['index', 'qdrant', '--numbers', '16', '--settings', settings]
      const without = start(args)
      await without.says('is not shown')
      without.type(SECRET)
      await without.says('Then type its name')
      without.type(/This is "(.*)" of Qdrant/.exec(without.read())![1]!)
      expect([await without.ended, without.read()]).toEqual([1, expect.stringMatching(/– signs in: not_trusted\n +The certificate of .* is not trusted/)])

      const known = start([...args, '--certificate', written('authority.pem', authority.certificate)])
      await known.says('is not shown')
      known.type(SECRET)
      await known.says('Then type its name')
      known.type(/This is "(.*)" of Qdrant/.exec(known.read())![1]!)
      expect([await known.ended, known.read()]).toEqual([0, expect.stringContaining('✓ signs in')])
    } finally {
      await inFront.stop(true)
      await store.close()
    }
  }, 60_000)
  test('a wrong secret: it says so, with its code, and nothing is written down as tried', async () => {
    const store = await startQdrant({ key: SECRET })
    try {
      const before = tried()
      const one = start(['index', 'qdrant', '--settings', written('index.yaml', `url: ${store.url}\nsign_in: key\nuse: write\n`)])
      await one.says('is not shown')
      one.type('another one')
      await one.says('Then type its name')
      one.type(/This is "(.*)" of Qdrant/.exec(one.read())![1]!)
      expect([await one.ended, one.read()]).toEqual([1, expect.any(String)])
      expect(one.read()).toContain('· signs in: it does not let this account in (sign_in_needed)')
      expect(tried()).toEqual(before)
    } finally {
      await store.close()
    }
  })
  test('a model: the longest texts only when somebody agrees, and the tokens of both sides', async () => {
    const vendors = await startVendors()
    try {
      vendors.otherwise = goodModel
      const file = written('model.yaml', `connection:\n  address: ${vendors.address}/v1\n  key: { env: PROVEN_KEY }\nmodel: { model: made-up-1, sees: true, contextTokens: 8000, maxOutputTokens: 400 }\n`)
      const one = start(['model', 'openai-compatible', '--settings', file])
      await one.says('PROVEN_KEY')
      one.type(SECRET)
      await one.says('up to 200 short questions')
      one.type('n')
      await one.says('Is that the right place?')
      one.type('y')
      expect([await one.ended, one.read()]).toEqual([0, expect.stringMatching(/counts tokens as its maker does: \d+ calls, ours [\d,]+, invoice [\d,]+/)])
      expect(one.read()).toMatch(/· reads its longest text: /)
      expect(one.read()).not.toContain(SECRET)
      expect(everything()).not.toContain(SECRET)
      expect(vendors.seen).toHaveLength(3)
    } finally {
      await vendors.close()
    }
  }, 60_000)
})
