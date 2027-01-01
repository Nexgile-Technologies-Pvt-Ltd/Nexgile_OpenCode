/** SHW-4: the pages of a shared chat's creations: drawn one after another, kept where the agent does not reach them, and never with a secret. */
import { afterEach, beforeEach, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SHARED_CHAT_LIMITS } from '@nexgile/platform-client'
import { type CreationsOptions, SharedCreations } from './creations'

let folder: string
beforeEach(() => { folder = join(mkdtempSync(join(tmpdir(), 'shared-pages-')), 'pages') })
afterEach(() => rmSync(join(folder, '..'), { recursive: true, force: true }))

const chat = { id: 'one', workspaceRoot: '/ws' }
const page = (html: string, more: object = {}) => ({ html, keys: [], personal: [], ...more }) as never
async function pages(draw: CreationsOptions['draw'], known: CreationsOptions['known'] = text => text) {
  const heard: string[] = []
  const log: string[] = []
  const made = new SharedCreations({ folder, known, draw, changed: id => { heard.push(id) }, log: reason => { log.push(reason) } })
  await made.start()
  /** Once it is no longer coming. */
  const of = async (id: string, version = 1, from = chat) => {
    for (let i = 0; i < 400 && made.of(from, id, version) === 'coming'; i++) await Bun.sleep(5)
    return made.of(from, id, version)
  }
  return { made, heard, log, of }
}

it('draws one at a time, each version once, and says when it is there', async () => {
  let [now, most] = [0, 0]
  const drawn: string[] = []
  const { made, heard, of } = await pages(async (_root, id, version) => {
    most = Math.max(most, ++now)
    await Bun.sleep(5)
    now--
    drawn.push(`${id}/${version}`)
    return page(`<h1>${id} ${version}</h1>`)
  })
  for (const [id, version] of [['a', 1], ['b', 1], ['a', 1], ['a', 2]] as const) expect(made.of(chat, id, version)).toBe('coming')
  const last = await of('a', 2)
  expect(last).toMatchObject({ key: expect.stringMatching(/^[0-9a-f]{64}$/), size: Buffer.byteLength('<h1>a 2</h1>'), found: [] })
  const { path } = last as { path: string }
  expect(readFileSync(path, 'utf8')).toBe('<h1>a 2</h1>')
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o077).toBe(0)
  expect({ drawn, most, heard }).toEqual({ drawn: ['a/1', 'b/1', 'a/2'], most: 1, heard: ['one', 'one', 'one'] })
})

it('keeps a page with a secret here, says what personal data is in one, and goes on after one that can not be drawn', async () => {
  const { of, log } = await pages(async (_root, id) => {
    if (id === 'broken') throw new TypeError('in /ws/secret-name')
    if (id === 'key') return page('<p>x</p>', { keys: [{ kind: 'key' }] })
    if (id === 'huge') return page('x'.repeat(SHARED_CHAT_LIMITS.fileBytes + 1))
    return page(id === 'known' ? 'tulip-42' : '<p>y</p>', { personal: [{ kind: 'ip_address' }, { kind: 'email' }] })
  }, text => text.replaceAll('tulip-42', '[secret]'))
  expect([await of('broken'), await of('key'), await of('known'), await of('huge')]).toEqual(['gone', 'held', 'held', 'too_large'])
  expect(await of('list')).toMatchObject({ found: ['email'] })
  expect(log).toEqual(['TypeError'])
  expect(readdirSync(folder)).toHaveLength(1)
})

it('leaves no page behind: not of the process before, nor of a chat that is not shared any more', async () => {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'old.html'), 'old')
  let go = () => {}
  const { made, heard, of } = await pages(async (_root, id) => {
    if (id === 'slow') await new Promise<void>(resolve => { go = resolve })
    return page(id)
  })
  expect(existsSync(join(folder, 'old.html'))).toBe(false)
  await of('a')
  made.of(chat, 'slow', 1)
  await Bun.sleep(5)
  made.forget('one')
  go()
  await of('b', 1, { ...chat, id: 'two' })
  await Bun.sleep(20)
  expect(readdirSync(folder)).toHaveLength(1)
  expect(heard).toEqual(['one', 'two'])
})
