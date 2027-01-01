/** PRQ-8 (#2322): why a job failed, out of its log: 30 made-up logs of six kinds of tools, and the logs that try to break the reader. */
import { describe, expect, test } from 'bun:test'
import { CHECK_LOG_MAX_CHARS, LogReader, partOfLog, plainLogLine } from '../check-logs.ts'
import { MADE_UP_LOGS } from './made-up-logs.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const REASON = 'AssertionError: expected 1 to be 2'
/** The same piece again and again, as a stream of many megabytes, and then `last`. */
function readMany(times: number, piece: string, last: string) {
  const reader = new LogReader()
  const chunk = bytes(piece)
  for (let i = 0; i < times; i++) reader.write(chunk)
  reader.write(bytes(last))
  return reader.end()
}

describe('the 30 made-up logs', () => {
  test('six kinds of tools, five each', () => {
    const tools = Map.groupBy(MADE_UP_LOGS, l => l.tool)
    expect([...tools.values()].map(l => l.length)).toEqual([5, 5, 5, 5, 5, 5])
  })

  test.each([CHECK_LOG_MAX_CHARS, 2_900])('the reason of each one is in at most %d characters', max => {
    const missed = MADE_UP_LOGS.filter(l => {
      const { text } = partOfLog(l.log, { max })
      expect(text.length).toBeLessThanOrEqual(max)
      return !l.reason.every(r => text.includes(r))
    })
    expect(missed.map(l => `${l.tool}: ${l.name}`)).toEqual([])
  })

  test('the same when the bytes come one by one', () => {
    for (const l of MADE_UP_LOGS.slice(0, 6)) {
      const reader = new LogReader()
      for (const byte of bytes(l.log)) reader.write(Uint8Array.of(byte))
      expect(reader.end()).toEqual(partOfLog(l.log))
    }
  })
})

describe('what a line shows', () => {
  test('colours, links, times, the marks of the hosts and the earlier states of a progress bar go', () => {
    const lines: Array<[string, string]> = [
      ['\u001b[31mFAIL\u001b[0m src/a.test.ts', 'FAIL src/a.test.ts'],
      ['\u001b]8;;http://x\u0007link\u001b]8;;\u0007', 'link'],
      ['2026-05-22T12:15:46.917001Z 00O hi', 'hi'],
      ['2026-05-22T12:15:46.9170012Z hi', 'hi'],
      ['##[error]boom', 'ERROR: boom'],
      ['##[command]bun test', '$ bun test'],
      ['##[group]Install', 'Install'],
      ['##[debug]x', ''], ['##[endgroup]', ''], ['##vso[task.setvariable variable=a]b', ''], ['section_end:123:abc', ''],
      [' 10 %\r 50 %\r100 %', '100 %'],
      ['a\u0000b', 'ab'],
    ]
    expect(lines.map(([raw]) => plainLogLine(raw))).toEqual(lines.map(([, plain]) => plain))
  })
})

describe('encodings', () => {
  const utf16 = (text: string, swap = false) => {
    const b = Buffer.from(text, 'utf16le')
    return new Uint8Array(swap ? b.swap16() : b)
  }
  test('UTF-16, with its mark in both orders and without one', () => {
    const log = `line one\r\n${'ok\r\n'.repeat(2_000)}${REASON}\r\nend\r\n`
    for (const b of [utf16(`\ufeff${log}`), utf16(`\ufeff${log}`, true), utf16(log)]) expect(partOfLog(b).text).toContain(REASON)
  })
  test('bytes that are no text do not stop it', () => {
    expect(partOfLog(new Uint8Array([...bytes('a\n'), 0xff, 0xfe, 0x80, ...bytes(`\n${REASON}\n`)])).text).toContain(REASON)
  })
})

describe('50 MB', () => {
  test.each([
    ['lines that are fine', 800, '\u001b[32m✓\u001b[0m a test that is fine (3 ms)\n'.repeat(1_500)],
    ['no line break', 800, 'a'.repeat(65_536)],
    ['one progress bar', 2_600, '\r 12% done of it all'.repeat(1_000)],
    ['errors that a test wanted to see', 800, 'Error: boom of the server\n    at x.js:1\n'.repeat(1_600)],
  ])('%s: the reason at the end is found, in few characters and seconds', (_, times, piece) => {
    const started = performance.now()
    const part = readMany(times, piece, ` \n${REASON}\n`)
    expect(part.text).toContain(REASON)
    expect(part.text.length).toBeLessThanOrEqual(CHECK_LOG_MAX_CHARS)
    expect(performance.now() - started).toBeLessThan(20_000)
  }, 30_000)
})

describe('secrets', () => {
  const KEY = `-----BEGIN RSA PRIVATE KEY-----\n${Array.from({ length: 20 }, (_, i) => `MIIEowIBAAKCAQEA${i}abcdef`).join('\n')}\n-----END RSA PRIVATE KEY-----` // gitleaks:allow: a test value, not a secret (OPS-05)

  test('a private key goes with all its lines, also when only some of its lines are asked for', () => {
    const log = `start\n${KEY}\nerror: it failed\npassword=hunter2hunter2\n`
    for (const o of [{}, { from: 5, to: 12 }, { from: 1, to: 100 }]) expect(partOfLog(log, o).text).not.toMatch(/MIIEow|hunter2/)
    expect(partOfLog(log).text).toContain('error: it failed')
  })
  test('a long line is hidden before it is cut, so that no half of a key is left', () => {
    const token = `ghp_${'A1b2C3d4'.repeat(5)}`
    for (const at of [200, 230, 245, 249, 3_990]) expect(partOfLog(`error: ${'x '.repeat(at / 2)}${token}${' y'.repeat(900)}\n`).text).not.toContain(token.slice(0, 12))
  })
  test('what the caller knows besides', () => {
    expect(partOfLog('error: the shop is called Meridian\n', { hide: text => text.replaceAll('Meridian', '[hidden]') }).text).not.toContain('Meridian')
  })
})

describe('by line', () => {
  const log = Array.from({ length: 100 }, (_, i) => `l${i + 1}`).join('\n')
  test('from and to, with the numbers of the host; past the end there is nothing', () => {
    expect(partOfLog(log, { from: 98, to: 120 }).text).toContain('l98\nl99\nl100')
    expect(partOfLog(log, { from: 98, to: 120 }).text).not.toContain('l97')
    expect(partOfLog(log, { from: 200, to: 210 })).toMatchObject({ text: '', lines: 100 })
  })
  test('it stops reading after the last line that is wanted', () => {
    const reader = new LogReader({ from: 1, to: 3 })
    reader.write(bytes(`${log}\n`.repeat(50)))
    expect(reader.isEnough).toBe(true)
    expect(reader.end()).toMatchObject({ isWhole: false })
  })
  test('an empty log has no text, and one without a sign of a failure gives its end', () => {
    expect(partOfLog('')).toMatchObject({ text: '', hasSign: false })
    const part = partOfLog('hello\nworld\n')
    expect(part.text).toContain('world')
    expect(part.hasSign).toBe(false)
  })
})
