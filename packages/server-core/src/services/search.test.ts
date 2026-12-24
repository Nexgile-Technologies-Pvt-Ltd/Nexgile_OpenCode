import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { CONSOLE_LOGGER, type PlatformServices } from '../runtime/platform'
import { searchSessions, setSearchPlatform } from './search'

let sessionsDir: string

const quiet = { ...CONSOLE_LOGGER, info: () => {}, debug: () => {}, warn: () => {} }

function chat(id: string, messages: Record<string, unknown>[]): void {
  mkdirSync(join(sessionsDir, id), { recursive: true })
  const lines = [{ id, name: 'header' }, ...messages.map((message, index) => ({ id: `m${index}`, timestamp: index, ...message }))]
  writeFileSync(join(sessionsDir, id, 'session.jsonl'), lines.map(line => JSON.stringify(line)).join('\n') + '\n')
}

const find = async (query: string, options?: Parameters<typeof searchSessions>[2]) =>
  (await searchSessions(query, sessionsDir, options)).map(result => result.sessionId).sort()

beforeAll(() => {
  setSearchPlatform({ appRootPath: resolve(import.meta.dir, '../../../..'), resourcesPath: '', isPackaged: false, logger: quiet } as unknown as PlatformServices)
  sessionsDir = mkdtempSync(join(tmpdir(), 'session-search-'))
  chat('quotes', [{ type: 'user', content: 'Set "FREEZE_REGION" in C:\\deploy\\env and tell me' }])
  chat('base64', [
    { type: 'user', content: 'How do I decode base64 in Kotlin?' },
    { type: 'user', content: 'What is wrong in this picture?', attachments: [{ name: 'deck.png', thumbnailBase64: 'aGVsbG8gd29ybGQ=' }] },
  ])
  chat('steps', [
    { type: 'assistant', content: 'I will read the saffron file first.', isIntermediate: true },
    { type: 'user', content: 'saffron, for the model only', hidden: true },
    { type: 'tool', content: 'Running Read...', toolResult: 'saffron' },
    { type: 'assistant', content: 'Done.' },
  ])
  chat('twice', [{ type: 'assistant', content: 'Köln first.\n\nThen KÖLN again, 日本語.' }])
})

afterAll(() => rmSync(sessionsDir, { recursive: true, force: true }))

describe('searchSessions', () => {
  it('finds words with quotes and backslashes as the person wrote them', async () => {
    expect(await find('"FREEZE_REGION"')).toEqual(['quotes'])
    expect(await find('C:\\deploy')).toEqual(['quotes'])
  })

  it('looks at the words of a message, not at the names of the fields around them', async () => {
    for (const query of ['content', 'timestamp', '"type":"user"', 'm0', 'thumbnail']) expect(await find(query)).toEqual([])
  })

  it('finds a message that names base64 and one with a picture', async () => {
    expect(await find('base64')).toEqual(['base64'])
    expect(await find('this picture')).toEqual(['base64'])
    expect(await find('aGVsbG8')).toEqual([])
  })

  it('leaves out what the chat does not show as a message', async () => {
    expect(await find('saffron')).toEqual([])
  })

  it('counts every occurrence, whatever its case, with the words around the first', async () => {
    const [result] = await searchSessions('köln', sessionsDir)
    expect(result).toMatchObject({ sessionId: 'twice', matchCount: 2 })
    expect(result!.matches[0]).toMatchObject({ matchText: 'Köln', snippet: 'Köln first. Then KÖLN again, 日本語.' })
    expect(await find('日本語')).toEqual(['twice'])
  })

  it('stops only the search the same caller had running', async () => {
    const [olivia, eddie] = await Promise.all([
      find('Kotlin', { callerId: 'olivia' }),
      find('FREEZE_REGION', { callerId: 'eddie' }),
    ])
    expect(olivia).toEqual(['base64'])
    expect(eddie).toEqual(['quotes'])
  })
})
