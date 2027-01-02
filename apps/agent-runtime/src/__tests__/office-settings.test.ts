import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import { main } from '../main.ts'
import { readOfficeCommand, startOffice } from '../office-command.ts'
import { parseOfficeSettings } from '../office-settings.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { VERSION } from '../version.ts'
import { ENV, SOUND } from './sound-settings.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const OLD_KEY = 'older-key-of-a-test-0123456789abcdef'
const env = { ...ENV, OFFICE_KEY: KEY, OLD_KEY, PATH: process.env.PATH }
const read = (text: string) => parseOfficeSettings(text, { folder: '/etc/nexgile-agents', env: { ...env, SHORT: 'short-secret' } })
const problemsOf = (work: () => unknown): string[] => {
  try {
    work()
  } catch (err) {
    if (err instanceof SettingsError) return err.message.split('\n')
    throw err
  }
  return []
}

describe('the settings of the service for files of old Office programs', () => {
  test('the least, and everything', () => {
    expect(read('key: { env: OFFICE_KEY }')).toEqual({ listen: { host: '127.0.0.1', port: 4170 }, key: KEY, oldKey: null, atOnce: 2, endsWithInput: false })
    expect(read('key: { env: OFFICE_KEY }\noldKey: { env: OLD_KEY }\nlisten: 0.0.0.0:4171\natOnce: 4\nendsWithInput: true')).toEqual({ listen: { host: '0.0.0.0', port: 4171 }, key: KEY, oldKey: OLD_KEY, atOnce: 4, endsWithInput: true })
  })

  test.each<[string, string]>([
    ['key: short-secret', 'key (line 1): is a secret, so it does not stand in this file: write { env: NAME } for a variable of the environment, or { file: /path } for a file'],
    ['atOnce: 2', 'key: is missing'],
    ['key: { env: OFFICE_KEY }\noldKey: { env: SHORT }', 'oldKey (line 2): is not at least 32 random characters: make it with "openssl rand -hex 32"'],
    ['key: { env: SHORT }', 'key (line 1): is not at least 32 random characters: make it with "openssl rand -hex 32"'],
    ['key: { env: OFFICE_KEY }\nlisten: 4170', 'listen (line 2): has to be a text'],
    ['key: { env: OFFICE_KEY }\nlisten: "0.0.0.0:99999"', 'listen (line 2): is not an address with a port, such as 0.0.0.0:4170'],
    ['key: { env: OFFICE_KEY }\natOnce: 0', 'atOnce (line 2): has to be 1 or more'],
    ['key: { env: OFFICE_KEY }\natOnce: 33', 'atOnce (line 2): has to be 32 or less'],
    ['key: { env: OFFICE_KEY }\nseconds: 5', 'seconds (line 2): is not a setting'],
  ])('%s', (text, problem) => {
    expect(problemsOf(() => read(text))).toEqual([problem])
    expect(problem).not.toContain('short-secret')
  })
})

test('"office" in the settings of the Runtime is an address and a key, or nothing', () => {
  const readRuntime = (office: string) => parseSettings(`${SOUND}${office}`, { folder: '/', env })
  expect([readRuntime('').office, readRuntime('office: null').office]).toEqual([null, null])
  expect(readRuntime('office: { address: "http://agents-office:4170/", requireTls: false, key: { env: OFFICE_KEY } }').office).toEqual({ address: 'http://agents-office:4170', key: KEY })
  expect(problemsOf(() => readRuntime('office: { address: "http://agents-office:4170", key: { env: OFFICE_KEY } }'))[0]).toStartWith('office.address (line 32): has to begin with https://')
  expect(problemsOf(() => readRuntime('office: { address: "https://office.acme.test" }'))).toEqual(['office.key (line 32): is missing'])
})

describe('the command "office"', () => {
  const folder = mkdtempSync(join(tmpdir(), 'office-command-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  const at = (name: string, text: string | Uint8Array) => (writeFileSync(join(folder, name), text), join(folder, name))
  const run = async (args: string[], more: Record<string, string | undefined> = {}) => {
    const [out, err]: [string[], string[]] = [[], []]
    const code = await main(['office', ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, { ...env, ...more })
    return { code, out: out.join('\n'), err: err.join('\n') }
  }

  test('how it is written', () => {
    expect(readOfficeCommand(['serve'])).toEqual({ what: 'serve' })
    expect(readOfficeCommand(['state', '--settings', 's.yaml'])).toEqual({ what: 'state', settings: 's.yaml' })
    expect(readOfficeCommand(['try', 'a.doc', '--settings', 's.yaml'])).toEqual({ what: 'try', file: 'a.doc', settings: 's.yaml' })
    expect(readOfficeCommand(['print', 'a.docx', 'a.pdf', '--settings', 's.yaml'])).toEqual({ what: 'print', file: 'a.docx', pdf: 'a.pdf', settings: 's.yaml' })
    for (const args of [['print'], ['print', 'a.docx'], ['print', 'a.docx', ''], ['print', 'a', 'b', 'c'], [], ['go'], ['serve', 'x'], ['serve', '--settings', ''], ['serve', '--other', 'a'], ['try'], ['try', ''], ['try', 'a.doc', 'b.doc']]) expect([args, readOfficeCommand(args)]).toEqual([args, null])
  })

  test('says what is wrong, that there is no such service, and that LibreOffice is not here', async () => {
    const sound = at('office.yaml', 'key: { env: OFFICE_KEY }\nlisten: 127.0.0.1:1\n')
    expect(await run([])).toMatchObject({ code: 2, err: expect.stringContaining('Usage: office serve') })
    expect(await run(['check', '--settings', sound])).toMatchObject({ code: 0, out: expect.stringContaining('every setting can be read') })
    expect(await run(['check'], { NEXGILE_AGENTS_OFFICE_SETTINGS: sound })).toMatchObject({ code: 0, out: expect.stringContaining(sound) })
    expect(await run(['serve', '--settings', at('wrong.yaml', 'atOnce: 0')])).toMatchObject({ code: 2, err: expect.stringContaining('2 settings are wrong') })
    expect(await run(['serve', '--settings', sound], { PATH: folder })).toMatchObject({ code: 1, err: 'LibreOffice ("soffice") is not here. The image "agent-office" of the release has it.' })
    expect(await run(['state', '--settings', at('runtime.yaml', SOUND)])).toMatchObject({ code: 1, err: expect.stringContaining('"office" is missing') })
    const away = at('away.yaml', `${SOUND}office: { address: "http://127.0.0.1:9", key: { env: OFFICE_KEY } }`)
    expect(await run(['state', '--settings', away])).toMatchObject({ code: 1, err: 'The service for files of old Office programs cannot be used now: the service for it does not answer.' })
  })

  test('asks the service as the Runtime does', async () => {
    const lines: string[] = []
    const log = { info: (event: string, fields?: object) => lines.push(JSON.stringify({ event, ...fields })), warn: () => {}, error: () => {} }
    const service = startOffice({ listen: { host: '127.0.0.1', port: 0 }, key: KEY, oldKey: null, atOnce: 1, endsWithInput: false }, log as never)
    try {
      const settings = at('here.yaml', `${SOUND}office: { address: "${service.url}", key: { env: OFFICE_KEY } }`)
      expect(await run(['state', '--settings', settings])).toMatchObject({ code: 0, out: `The service for files of old Office programs works. Its version is ${VERSION}. At this moment it opens 0 of at most 1 files, and 0 wait.` })
      expect(await run(['try', at('locked.doc', fixture('locked/letter.doc')), '--settings', settings])).toMatchObject({ code: 1, err: expect.stringContaining('password') })
      expect(await run(['try', at('words.txt', 'Plain words.'), '--settings', settings])).toEqual({ code: 0, out: '[Line 1]\nPlain words.', err: '' })
      expect(await run(['try', join(folder, 'not-there.doc'), '--settings', settings])).toMatchObject({ code: 2, err: expect.stringContaining('ENOENT') })
      if (Bun.which('soffice')) expect(await run(['try', at('terms.doc', fixture('old-office/terms.doc')), '--settings', settings])).toMatchObject({ code: 0, out: expect.stringMatching(/\w+ \w+ \w+/) })
      const pdf = join(folder, 'letter.pdf')
      const letter = at('letter.docx', wordFile({ body: p('Dear Ms Jansen') }))
      expect(await run(['print', at('words.docx', 'Plain words.'), pdf, '--settings', settings])).toMatchObject({ code: 2, err: expect.stringContaining('is no file of Word (.docx), Excel (.xlsx) or PowerPoint (.pptx).') })
      if (Bun.which('soffice')) {
        expect(await run(['print', letter, pdf, '--settings', settings])).toEqual({ code: 0, out: expect.stringMatching(/letter\.pdf is written: \d+ KB\.$/), err: '' })
        expect(readFileSync(pdf, 'latin1')).toStartWith('%PDF-')
        expect(await run(['print', letter, join(folder, 'no', 'letter.pdf'), '--settings', settings])).toMatchObject({ code: 2, err: expect.stringContaining('cannot be written (ENOENT)') })
      } else expect(await run(['print', letter, pdf, '--settings', settings])).toMatchObject({ code: 1, err: expect.stringContaining('the service has no LibreOffice.') })
      // kinds and sizes alone, and never a name or a word
      expect(lines[0]).toMatch(/^\{"event":"file_opened","do":"whole","type":"application\/msword","bytes":\d+,"ms":\d+,"ended":"read"\}$/)
      expect(() => startOffice({ listen: { host: '127.0.0.1', port: Number(new URL(service.url).port) }, key: KEY, oldKey: null, atOnce: 1, endsWithInput: false }, log as never)).toThrow('is taken by another program')
    } finally {
      await service.stop()
    }
  }, 60_000)
})
