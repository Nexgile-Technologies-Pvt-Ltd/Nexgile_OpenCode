/** The portable form of a graph: what stays behind. That it answers like the graph itself is shown with every question of `uses*.test.ts` (helpers.ts). */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { openPortableGraph } from '../portable.ts'
import { ask, build, hasNode, pack } from './helpers.ts'

const SHOP: Record<string, string> = {
  'src/mail.ts': "export const mailKey = 'made-up-key-of-the-mail-server-0001'\nexport function sendMail(to: string) {\n  return client('made-up-password-0002').post(to)\n}\nexport function client(key: string) {\n  return { key, post: (to: string) => to }\n}\n",
  'src/orders.ts': "import { sendMail } from './mail'\nexport function confirm(to: string) {\n  sendMail(to)\n  'made-up-text-0003'.trim().sendMail()\n}\n",
  'secret/keys.ts': "import { sendMail } from '../src/mail'\nexport function hiddenCaller() {\n  sendMail('a')\n}\n",
}

describe.skipIf(!hasNode)('the portable form of a graph', () => {
  let dir: string
  let store: string
  let root: string
  const textOf = (file: string) => SHOP[file] ?? null
  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-portable-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(SHOP)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('says who calls a function, as the graph does', async () => {
    await ask(store, root, [['uses', { symbol: 'sendMail' }], ['uses', { symbol: 'client' }], ['uses', { symbol: 'sendMial' }], ['uses', { symbol: 'src/mail.ts' }]])
    const graph = openPortableGraph(Database.deserialize(pack(store)))
    const { rows, target } = graph.usesOf({ symbol: 'sendMail' }, textOf)
    expect(target).toMatchObject({ file: 'src/mail.ts', line: 2, what: 'function' })
    expect(rows.map(row => `${row.how} ${row.name} ${row.file}`)).toContain('calls confirm src/orders.ts')
    expect(graph.usesOf({ symbol: 'sendMial' }, textOf).similar.map(thing => thing.name)).toEqual(['sendMail'])
  })

  it('has nothing of a file that the agent may not see, and no text that stands between quotes', () => {
    const all = pack(store).toString('latin1')
    expect(all).toContain('hiddenCaller')
    expect(all).toContain('mailKey')
    for (const text of ['made-up-key', 'made-up-password', 'made-up-text']) expect(all).not.toContain(text)
    const some = pack(store, ['secret/keys.ts'])
    for (const text of ['hiddenCaller', 'secret/keys']) expect(some.toString('latin1')).not.toContain(text)
    const { rows } = openPortableGraph(Database.deserialize(some)).usesOf({ symbol: 'sendMail' }, textOf)
    expect(rows.map(row => row.file)).not.toContain('secret/keys.ts')
    expect(rows.map(row => row.file)).toContain('src/orders.ts')
  })

  it('refuses what is none, and one of another version', () => {
    const other = new Database(':memory:')
    expect(() => openPortableGraph(other)).toThrow(expect.objectContaining({ graphCode: 'not_portable' }))
    other.exec('CREATE TABLE about (version INTEGER); INSERT INTO about VALUES (9)')
    expect(() => openPortableGraph(other)).toThrow(expect.objectContaining({ graphCode: 'other_version' }))
  })
})
