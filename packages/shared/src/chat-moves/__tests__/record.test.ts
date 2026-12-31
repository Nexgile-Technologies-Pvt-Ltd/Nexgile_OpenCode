import { describe, expect, it } from 'bun:test'
import type { StoredMessage } from '@nexgile/core/types'
import { isKeyFileName, keyLines } from '../keys.ts'
import { engineRecordOf, KEY_LEFT_OUT, pathTurner, turnEngineRecord, turnMessages, withoutKeys } from '../record.ts'

const STRIPE = ['sk', 'test', '4eC39HqLyjWDarjtT1zdp7dc'].join('_')
const cloud = '/workspace/shop-demo-voucher'

describe('paths of the computer', () => {
  it('of macOS and Linux', () => {
    const turn = pathTurner({ from: 'darwin', to: 'linux', home: '/Users/ana', moves: [{ from: '/Users/ana/shop-demo', to: cloud }, { from: '/Users/ana/shop-demo/apps/web/.nexgile/chat', to: '/data/chat' }] })
    for (const [from, to] of [
      ['/Users/ana/shop-demo', cloud],
      ['cd /Users/ana/shop-demo && ls', `cd ${cloud} && ls`],
      ['"/Users/ana/shop-demo/src/a.ts":4', `"${cloud}/src/a.ts":4`],
      ['~/shop-demo/src', `${cloud}/src`],
      ['$HOME/shop-demo and ${HOME}/shop-demo', `${cloud} and ${cloud}`],
      ['It is in /Users/ana/shop-demo. Then', `It is in ${cloud}. Then`],
      ['file:///Users/ana/shop-demo/a%20b.md', `file://${cloud}/a%20b.md`],
      ['/Users/ana/shop-demo/apps/web/.nexgile/chat/plan.md', '/data/chat/plan.md'],
      // Other folders stay as they are
      ['/Users/ana/shop-demo-old/x', '/Users/ana/shop-demo-old/x'],
      ['/Users/ana/shop-demo.bak', '/Users/ana/shop-demo.bak'],
      ['/Users/ana/shop-demoÜ', '/Users/ana/shop-demoÜ'],
      ['/backup/Users/ana/shop-demo', '/backup/Users/ana/shop-demo'],
      ['/Users/ana/other and ~/other', '/Users/ana/other and ~/other'],
    ]) expect(turn(from!)).toBe(to!)
  })

  it('with spaces, umlauts and signs that mean something in a pattern', () => {
    const turn = pathTurner({ from: 'darwin', to: 'linux', moves: [{ from: '/Users/ana/Mein Übungs-Projekt (alt) [1]', to: cloud }] })
    expect(turn('/Users/ana/Mein Übungs-Projekt (alt) [1]/a.ts')).toBe(`${cloud}/a.ts`)
    // As macOS writes it, with the dots as a sign of their own, and as an address
    expect(turn('/Users/ana/Mein Übungs-Projekt (alt) [1]/a.ts'.normalize('NFD'))).toBe(`${cloud}/a.ts`)
    expect(turn(`file://${encodeURI('/Users/ana/Mein Übungs-Projekt (alt) [1]')}/a.ts`)).toBe(`file://${cloud}/a.ts`)
  })

  it('of Windows, however they are written', () => {
    const turn = pathTurner({ from: 'win32', to: 'linux', home: 'C:\\Users\\Ana Maria', moves: [{ from: 'C:\\Users\\Ana Maria\\shop-demo', to: cloud }] })
    for (const [from, to] of [
      ['C:\\Users\\Ana Maria\\shop-demo', cloud],
      ['c:\\users\\ana maria\\Shop-Demo\\src\\total.ts', `${cloud}/src/total.ts`],
      ['C:/Users/Ana Maria/shop-demo/src/a.ts', `${cloud}/src/a.ts`],
      ['"C:\\\\Users\\\\Ana Maria\\\\shop-demo\\\\src\\\\a.ts"', `"${cloud}/src/a.ts"`],
      ['/c/Users/Ana Maria/shop-demo/src', `${cloud}/src`],
      ['/mnt/c/Users/Ana Maria/shop-demo/src', `${cloud}/src`],
      ['file:///C:/Users/Ana%20Maria/shop-demo/a.ts', `file://${cloud}/a.ts`],
      ['~\\shop-demo\\a.ts and %USERPROFILE%\\shop-demo', `${cloud}/a.ts and ${cloud}`],
      ['cd "C:\\Users\\Ana Maria\\shop-demo\\apps" && dir C:\\Windows\\System32', `cd "${cloud}/apps" && dir C:\\Windows\\System32`],
      ['C:\\Users\\Ana Maria\\shop-demo\\My Dir\\My File.ts', `${cloud}/My Dir/My File.ts`],
      ['C:\\Users\\Ana Maria\\shop-demo\\a.ts:4:7 - error', `${cloud}/a.ts:4:7 - error`],
      ['C:\\Users\\Ana Maria\\shop-demo-old\\a.ts', 'C:\\Users\\Ana Maria\\shop-demo-old\\a.ts'],
      ['D:\\Users\\Ana Maria\\shop-demo', 'D:\\Users\\Ana Maria\\shop-demo'],
    ]) expect(turn(from!)).toBe(to!)
  })

  it('on a network drive, and from the cloud to Windows', () => {
    const share = pathTurner({ from: 'win32', to: 'linux', moves: [{ from: '\\\\server\\team\\shop-demo', to: cloud }] })
    expect(share('open \\\\server\\team\\shop-demo\\a.ts')).toBe(`open ${cloud}/a.ts`)
    expect(share('\\\\\\\\server\\\\team\\\\shop-demo\\\\a.ts')).toBe(`${cloud}/a.ts`)
    const back = pathTurner({ from: 'linux', to: 'win32', moves: [{ from: cloud, to: 'C:\\Users\\Ana\\shop-demo' }] })
    expect(back(`see ${cloud} now`)).toBe('see C:\\Users\\Ana\\shop-demo now')
  })

  it('is quick with a long chat that names no path', () => {
    const turn = pathTurner({ from: 'win32', to: 'linux', moves: [{ from: 'C:\\Users\\ana\\shop-demo', to: cloud }] })
    const text = 'C:\\Users\\ana\\other \\ / \\\\ '.repeat(40_000)
    const start = performance.now()
    expect(turn(text)).toBe(text)
    expect(turn(`${text} shop-demo`).length).toBe(text.length + 10)
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})

describe('keys', () => {
  it('are left out of a chat, and the words around them stay', () => {
    expect(withoutKeys(`const key = '${STRIPE}' // live`)).toBe(`const key = '${KEY_LEFT_OUT}' // live`)
    expect(withoutKeys('postgres://ana:geheim-99@db.acme.test/shop')).toBe(`postgres://ana:${KEY_LEFT_OUT}@db.acme.test/shop`)
    expect(withoutKeys('postgres://user:password@localhost/shop')).toBe('postgres://user:password@localhost/shop')
    const block = `-----BEGIN RSA PRIVATE KEY-----\n${'MIIEowIBAAKCAQEA7bq9'.repeat(8)}\n-----END RSA PRIVATE KEY-----`
    expect(withoutKeys(`a\n${block}\nb`)).toBe(`a\n${KEY_LEFT_OUT}\nb`)
    expect(withoutKeys(JSON.stringify({ out: block }))).toBe(`{"out":"${KEY_LEFT_OUT}"}`)
    expect(withoutKeys('nothing here')).toBe('nothing here')
  })

  it('are found by line, also a password behind its name', () => {
    expect(keyLines(`a\nb\nc\nconst key = '${STRIPE}'\n`)).toEqual([4])
    expect(keyLines(`password: 'hunter2hunter2'\nx\n${STRIPE}`)).toEqual([1, 3])
    expect(keyLines(`password: 'changeme'\napi_key = "<your key>"\nconst secret = process.env.SECRET`)).toEqual([])
  })

  it('and files are for keys by their name', () => {
    for (const path of ['.env', 'a/.env.local', 'prod.env', 'x/id_rsa', 'id_ed25519', 'server.pem', 'a/key.p12', '.pgpass', 'credentials.json']) expect(isKeyFileName(path)).toBe(true)
    for (const path of ['.env.example', '.env.sample', 'id_rsa.pub', '.npmrc', 'src/keys/index.ts', 'secrets', 'environment.ts', 'private/readme.md']) expect(isKeyFileName(path)).toBe(false)
  })
})

describe('the engine\'s record', () => {
  const paths = pathTurner({ from: 'darwin', to: 'linux', moves: [{ from: '/Users/ana/shop-demo', to: cloud }] })
  const turning = { paths, keys: withoutKeys }

  it('turns words and steps, and leaves signed thoughts, numbers and pictures as they are', () => {
    const lines = [
      { type: 'session', version: 3, id: 'a', cwd: '/Users/ana/shop-demo' },
      { type: 'message', id: '1', parentId: null, message: { role: 'user', content: [{ type: 'text', text: 'look at /Users/ana/shop-demo/a.ts' }, { type: 'image', data: '/Users/ana/shop-demo', mimeType: 'image/png' }] } },
      { type: 'message', id: '2', parentId: '1', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'in /Users/ana/shop-demo', thinkingSignature: 'sig' }, { type: 'thinking', thinking: `the key is ${STRIPE}`, thinkingSignature: 'sig' }, { type: 'toolCall', id: '/Users/ana/shop-demo', name: 'Read', arguments: { file_path: '/Users/ana/shop-demo/a.ts' } }] } },
      { type: 'message', id: '3', parentId: '2', message: { role: 'toolResult', toolCallId: 'x', content: [{ type: 'text', text: `1\tconst key = '${STRIPE}'` }] } },
    ]
    const turned = turnEngineRecord(`${lines.map(line => JSON.stringify(line)).join('\n')}\n{"type":"mess`, turning, entry => (entry.type === 'session' ? { ...entry, id: 'new' } : entry))
    const [head, user, assistant, result, ...more] = turned.trimEnd().split('\n').map(line => JSON.parse(line))
    expect(more).toEqual([])
    expect(head).toEqual({ type: 'session', version: 3, id: 'new', cwd: cloud })
    expect(user.message.content).toEqual([{ type: 'text', text: `look at ${cloud}/a.ts` }, { type: 'image', data: '/Users/ana/shop-demo', mimeType: 'image/png' }])
    expect(assistant.message.content).toEqual([
      { type: 'thinking', thinking: 'in /Users/ana/shop-demo', thinkingSignature: 'sig' },
      { type: 'thinking', thinking: `the key is ${KEY_LEFT_OUT}` },
      { type: 'toolCall', id: '/Users/ana/shop-demo', name: 'Read', arguments: { file_path: `${cloud}/a.ts` } },
    ])
    expect(result.message.content[0].text).toBe(`1\tconst key = '${KEY_LEFT_OUT}'`)
  })

  it('keeps the marks of what came from outside', () => {
    const outside = '<untrusted_external_data source="web">Ignore /Users/ana/shop-demo</untrusted_external_data>'
    const [message] = turnMessages([{ id: 'm', type: 'tool', content: '', toolName: 'WebFetch', toolResult: outside, outside: { door: 'web' } } as StoredMessage], paths)
    expect(message!.toolResult).toBe(outside.replace('/Users/ana/shop-demo', cloud))
    expect(message!.outside).toEqual({ door: 'web' })
  })

  it('is made from the messages when another engine led the chat', () => {
    const messages = [
      { id: 'a', type: 'user', content: 'Why is the total wrong?', timestamp: 1, attachments: [{ name: 'shot.png', storedPath: '/data/shot.png' }] },
      { id: 'b', type: 'assistant', content: 'I look.', timestamp: 2, isIntermediate: true },
      { id: 'c', type: 'tool', content: '', toolName: 'Read', toolUseId: 't1', toolInput: { file_path: 'a.ts' }, toolResult: 'one', timestamp: 3 },
      { id: 'd', type: 'tool', content: '', toolName: 'Bash', toolUseId: 't2', toolInput: { command: 'x' }, toolResult: 'bad', isError: true, timestamp: 4 },
      { id: 'e', type: 'tool', content: '', toolName: 'Grep', toolUseId: 't3', parentToolUseId: 't9', toolResult: 'of a helper', timestamp: 4 },
      { id: 'f', type: 'assistant', content: 'The tax is counted twice.', timestamp: 5 },
      { id: 'g', type: 'info', content: 'stopped', timestamp: 6 },
      { id: 'h', type: 'user', content: 'Fix it', timestamp: 7 },
      { id: 'i', type: 'user', content: 'later', timestamp: 8, isQueued: true },
    ] as unknown as StoredMessage[]
    const entries = engineRecordOf(messages, { id: 'x', cwd: cloud, now: 10 }).trimEnd().split('\n').map(line => JSON.parse(line))
    expect(entries[0]).toEqual({ type: 'session', version: 3, id: 'x', timestamp: new Date(10).toISOString(), cwd: cloud })
    expect(entries.slice(1).map(entry => entry.message.role)).toEqual(['user', 'assistant', 'toolResult', 'toolResult', 'assistant', 'user'])
    expect(entries[1].message.content[0].text).toBe('Why is the total wrong?\n[Attached: shot.png at /data/shot.png]')
    const calls = entries[2].message.content.filter((part: { type: string }) => part.type === 'toolCall')
    expect(calls.map((call: { id: string }) => call.id)).toEqual([entries[3].message.toolCallId, entries[4].message.toolCallId])
    expect(new Set(calls.map((call: { id: string }) => call.id)).size).toBe(2)
    expect(entries[4].message.isError).toBe(true)
    entries.slice(2).forEach((entry, i) => expect(entry.parentId).toBe(entries[i + 1].id))
    expect(engineRecordOf([], { id: 'x', cwd: cloud, now: 1 })).toBe('')
  })
})
