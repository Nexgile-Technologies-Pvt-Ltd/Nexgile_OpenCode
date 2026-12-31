/**
 * DSK-16: release health from a capture endpoint, the halt rules and the rollout record (scripts/release/release-health.ts).
 * The envelopes have the shapes the app's Sentry SDK (@sentry/electron 7.7) sends: a session per run with the crash
 * report ID as `did`, updated when it ends; an unhandled error as an event; a native crash as an event with a minidump.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  appendRecord,
  haltDecision,
  main,
  parseChange,
  parseEnvelope,
  readCaptureFile,
  RECORD_HEADER,
  releaseHealth,
  startCapture,
  type Envelope,
} from '../release/release-health.ts'

const SDK = { name: 'sentry.javascript.electron', version: '7.7.0' }

function sessionEnvelope(sid: string, did: string, release: string, status: string, errors = 0): string {
  return [
    JSON.stringify({ sent_at: '2026-12-10T02:19:35.035Z', sdk: SDK }),
    JSON.stringify({ type: 'session' }),
    JSON.stringify({ sid, init: true, started: '2026-12-10T02:19:28.351Z', timestamp: '2026-12-10T02:19:35.035Z', status, errors, did, attrs: { release, environment: 'production' } }),
  ].join('\n')
}

function errorEnvelope(user: string, release: string, value: string, handled = false): string {
  return [
    JSON.stringify({ event_id: 'e'.repeat(32), sdk: SDK, trace: { release, public_key: 'rehearsal' } }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify({ release, user: { id: user }, exception: { values: [{ type: 'Error', value, mechanism: { type: 'onunhandledrejection', handled } }] } }),
  ].join('\n')
}

function minidumpEnvelope(user: string, release: string): Buffer {
  const dump = Buffer.from([0x4d, 0x44, 0x4d, 0x50, 0x0a, 0x00, 0xff, 0x0a, 0x7b])
  return Buffer.concat([
    Buffer.from(`${JSON.stringify({ event_id: 'f'.repeat(32), sdk: SDK })}\n`),
    Buffer.from(`${JSON.stringify({ type: 'event' })}\n`),
    Buffer.from(`${JSON.stringify({ release, user: { id: user }, level: 'fatal', tags: { 'event.process': 'browser' } })}\n`),
    Buffer.from(`${JSON.stringify({ type: 'attachment', length: dump.length, filename: 'minidump.dmp', attachment_type: 'event.minidump' })}\n`),
    dump,
    Buffer.from('\n'),
  ])
}

const parse = (bodies: Array<string | Buffer>): Envelope[] => bodies.map(body => parseEnvelope(body))

describe('parseEnvelope', () => {
  test('reads JSON items and steps over a binary minidump by its length, newlines and all', () => {
    const envelope = parseEnvelope(minidumpEnvelope('u1', '1.0.0'))
    expect(envelope.items.map(i => i.header.type)).toEqual(['event', 'attachment'])
    expect(envelope.items[1]!.payload).toBeNull()
    expect(envelope.items[0]!.payload).toMatchObject({ level: 'fatal' })
  })
})

describe('releaseHealth', () => {
  test('counts a session once, by its worst status, and its crash report ID as a user', () => {
    const envelopes = parse([
      sessionEnvelope('s1', 'u1', '1.0.0', 'exited'),
      sessionEnvelope('s2', 'u1', '1.0.0', 'crashed', 1),
      // The SDK reports the crashed run again as abnormal on the next start: still one crashed session
      sessionEnvelope('s2', 'u1', '1.0.0', 'abnormal', 1),
      sessionEnvelope('s3', 'u2', '1.0.0', 'exited'),
      sessionEnvelope('s4', 'u2', '1.0.0', 'abnormal', 1),
      sessionEnvelope('s5', 'u3', '0.9.0', 'crashed', 1),
    ])
    const health = releaseHealth(envelopes, '1.0.0')
    expect(health).toMatchObject({ release: '1.0.0', sessions: 4, crashed: 1, abnormal: 1, errored: 0, crashFreeSessions: 75, users: 2 })
  })

  test('adds aggregated sessions', () => {
    const aggregate = [
      JSON.stringify({ sdk: SDK }),
      JSON.stringify({ type: 'sessions' }),
      JSON.stringify({ aggregates: [{ started: '2026-12-10T00:00:00Z', exited: 197, errored: 1, crashed: 2 }], attrs: { release: '1.0.0' } }),
    ].join('\n')
    expect(releaseHealth(parse([aggregate]), '1.0.0')).toMatchObject({ sessions: 200, crashed: 2, errored: 1, crashFreeSessions: 99 })
  })

  test('groups crashes (unhandled errors and native crashes), counts their users and tells new groups from old ones', () => {
    const envelopes = parse([
      sessionEnvelope('a', 'u1', '1.0.0', 'exited'),
      sessionEnvelope('b', 'u2', '1.0.0', 'exited'),
      sessionEnvelope('c', 'u3', '1.0.0', 'exited'),
      sessionEnvelope('d', 'u4', '1.0.0', 'exited'),
      errorEnvelope('u1', '1.0.0', 'cannot read the workspace'),
      errorEnvelope('u2', '1.0.0', 'cannot read the workspace'),
      errorEnvelope('u9', '0.9.0', 'known since 0.9'),
      errorEnvelope('u3', '1.0.0', 'known since 0.9'),
      // A handled error is not a crash
      errorEnvelope('u4', '1.0.0', 'a handled warning', true),
      minidumpEnvelope('u4', '1.0.0'),
    ])
    const health = releaseHealth(envelopes, '1.0.0')
    expect(health.crashGroups).toEqual([
      { key: 'Error: cannot read the workspace', events: 2, users: 2, usersPercent: 50, isNew: true },
      { key: 'Error: known since 0.9', events: 1, users: 1, usersPercent: 25, isNew: false },
      { key: 'native crash (minidump)', events: 1, users: 1, usersPercent: 25, isNew: true },
    ])
  })

  test('no sessions: crash-free sessions is unknown, not 100%', () => {
    expect(releaseHealth([], '1.0.0')).toMatchObject({ sessions: 0, crashFreeSessions: null, users: 0, crashGroups: [] })
  })
})

describe('haltDecision (docs/release.md "Before a stable release" step 5)', () => {
  const base = { release: '1.0.0', crashed: 0, abnormal: 0, errored: 0, users: 1000, crashGroups: [] }

  test('crash-free sessions under 99.5% halts only from 200 sessions', () => {
    expect(haltDecision({ ...base, sessions: 199, crashFreeSessions: 90 })).toEqual({ halt: false, reasons: [] })
    expect(haltDecision({ ...base, sessions: 200, crashFreeSessions: 99.5 })).toEqual({ halt: false, reasons: [] })
    expect(haltDecision({ ...base, sessions: 200, crashFreeSessions: 99.49 })).toEqual({
      halt: true,
      reasons: ['crash-free sessions 99.49% < 99.5% over 200 sessions'],
    })
  })

  test('a new crash group over 1% of the users halts; an old one or one at 1% does not', () => {
    const group = (usersPercent: number, isNew: boolean) => ({ key: 'Error: x', events: 20, users: usersPercent * 10, usersPercent, isNew })
    expect(haltDecision({ ...base, sessions: 50, crashFreeSessions: 100, crashGroups: [group(1, true), group(5, false)] }).halt).toBe(false)
    expect(haltDecision({ ...base, sessions: 50, crashFreeSessions: 100, crashGroups: [group(1.1, true)] })).toEqual({
      halt: true,
      reasons: ['new crash group "Error: x" reached 11 of 1000 users (1.1% > 1%)'],
    })
  })
})

describe('the rollout record', () => {
  test('a new file gets the header, then one row per change; a halt is marked', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rollout-record-')), 'record.md')
    const time = new Date('2026-12-10T03:04:05Z')
    appendRecord(file, { time, version: '1.0.0', change: { from: 0, to: 10 }, reason: 'published', crashFreeSessions: null, sessions: 0, users: 0, source: 'capture endpoint' })
    appendRecord(file, { time, version: '1.0.0', change: { from: 10, to: 0 }, reason: 'new crash group | "Error: x"', crashFreeSessions: 98.25, sessions: 400, users: 120, source: 'Sentry release health' })
    expect(readFileSync(file, 'utf8')).toBe([
      ...RECORD_HEADER,
      '| 2026-12-10 03:04 | 1.0.0 | 0% → 10% | published | n/a | 0 | 0 | capture endpoint |',
      '| 2026-12-10 03:04 | 1.0.0 | 10% → 0% (halt) | new crash group \\| "Error: x" | 98.25% | 400 | 120 | Sentry release health |',
      '',
    ].join('\n'))
  })

  test('the header goes after what a file already holds', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rollout-record-')), 'record.md')
    writeFileSync(file, '## Rollout record of 1.0.0')
    appendRecord(file, { time: new Date('2026-12-10T00:00:00Z'), version: '1.0.0', change: { from: 10, to: 50 }, reason: '48 h, no halt', crashFreeSessions: 99.9, sessions: 900, users: 300, source: 'Sentry release health' })
    expect(readFileSync(file, 'utf8').split('\n').slice(0, 4)).toEqual(['## Rollout record of 1.0.0', '', ...RECORD_HEADER])
  })

  test('changes are percentages from and to', () => {
    expect(parseChange('10-50')).toEqual({ from: 10, to: 50 })
    expect(parseChange('50 → 0')).toEqual({ from: 50, to: 0 })
    expect(parseChange('0->100')).toEqual({ from: 0, to: 100 })
    expect(() => parseChange('10')).toThrow('--change must be')
    expect(() => parseChange('10-150')).toThrow('0 to 100')
  })
})

describe('the capture endpoint and the command line', () => {
  test('captures envelopes (gzip too) to the file, which health and record read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'capture-'))
    const out = join(dir, 'envelopes.jsonl')
    const capture = startCapture(0, out)
    try {
      expect(await (await fetch(`${capture.url}/healthz`)).text()).toBe('ok')
      const post = (body: string | Buffer, gzip = false) =>
        fetch(`${capture.url}/api/1/envelope/`, { method: 'POST', body: gzip ? gzipSync(body) : body, headers: gzip ? { 'content-encoding': 'gzip' } : {} })
      expect((await post(sessionEnvelope('s1', 'u1', '2.0.0', 'exited'))).status).toBe(200)
      expect((await post(sessionEnvelope('s2', 'u2', '2.0.0', 'crashed', 1), true)).status).toBe(200)
      expect((await post(minidumpEnvelope('u2', '2.0.0'))).status).toBe(200)
      expect((await fetch(`${capture.url}/other`, { method: 'POST', body: 'x' })).status).toBe(404)
    } finally {
      capture.stop()
    }
    expect(readCaptureFile(out)).toHaveLength(3)

    const lines: string[] = []
    expect(await main(['health', '--release', '2.0.0', '--envelopes', out], line => lines.push(line))).toBe(0)
    expect(lines.join('\n')).toBe([
      'Release 2.0.0: 2 sessions (1 crashed, 0 abnormal, 0 errored), crash-free sessions 50%, 2 users reporting',
      '  crash group (new): native crash (minidump): 1 events, 1 users (50%)',
      'HALT: new crash group "native crash (minidump)" reached 1 of 2 users (50% > 1%)',
    ].join('\n'))

    const record = join(dir, 'record.md')
    const now = () => new Date('2026-12-10T05:06:00Z')
    expect(await main(['record', '--file', record, '--version', '2.0.0', '--change', '50-0', '--reason', 'halt: new crash group', '--envelopes', out, '--source', 'capture endpoint (rehearsal)'], () => {}, now)).toBe(0)
    expect(await main(['record', '--file', record, '--version', '2.0.0', '--change', '0-100', '--reason', 'fixed', '--crash-free', '99.8', '--sessions', '510', '--users', '200'], () => {}, now)).toBe(0)
    expect(await main(['record', '--file', record, '--version', '2.0.0', '--point-latest-to', '1.9.0', '--reason', 'the way back', '--envelopes', out], () => {}, now)).toBe(0)
    expect(readFileSync(record, 'utf8').trim().split('\n').slice(2)).toEqual([
      '| 2026-12-10 05:06 | 2.0.0 | 50% → 0% (halt) | halt: new crash group | 50% | 2 | 2 | capture endpoint (rehearsal) |',
      '| 2026-12-10 05:06 | 2.0.0 | 0% → 100% | fixed | 99.8% | 510 | 200 | Sentry release health |',
      '| 2026-12-10 05:06 | 2.0.0 | latest/ points to 1.9.0 | the way back | 50% | 2 | 2 | capture endpoint |',
    ])
  })

  test('refuses missing or wrong arguments', async () => {
    expect(await main(['health', '--release', '1.0.0'])).toBe(2)
    expect(await main(['record', '--file', 'x.md', '--version', '1.0.0', '--change', '10-50', '--reason', 'r', '--crash-free', '101', '--sessions', '1', '--users', '1'])).toBe(2)
    expect(await main(['record', '--file', 'x.md', '--version', '1.0.0', '--change', '10-50', '--point-latest-to', '0.9.0', '--reason', 'r', '--crash-free', '1', '--sessions', '1', '--users', '1'])).toBe(2)
    expect(await main(['bogus'])).toBe(2)
  })
})

describe('docs/release.md "Before a stable release"', () => {
  const docs = readFileSync(join(import.meta.dir, '..', '..', 'docs', 'release.md'), 'utf8')
  const section = (heading: string) => {
    const start = docs.indexOf(`\n${heading}\n`)
    expect(start, heading).toBeGreaterThan(0)
    const rest = docs.slice(start + heading.length + 2)
    const end = rest.search(/\n#{2,3} /)
    return end === -1 ? rest : rest.slice(0, end)
  }

  test('the go/no-go list has the 22 lines of DSK-16 step 1, the nine security lines among them, and the one of Specs in depth (MSR-4), with Line, Evidence and Result', () => {
    const rows = section('### The go/no-go list').split('\n').filter(line => line.startsWith('| '))
    expect(rows[0]).toBe('| Line | Evidence | Result |')
    const lines = rows.slice(1)
    expect(lines).toHaveLength(22 + 1)
    expect(lines.filter(row => row.includes('bun run specs:depth gate'))).toHaveLength(1)
    for (const row of lines) expect(row.endsWith('| |'), row).toBe(true)
    const nine = ['check-electron-support.ts --release', 'bun audit --audit-level=high --json', 'security bug', 'Expiry dates more than 90 days away',
      'Offline backups', 'acknowledged a test message within 48 hours', 'Sentry alert rules', 'network capture of DSK-08 step 7', 'THIRD_PARTY_LICENSES.txt']
    for (const words of nine) expect(lines.filter(row => row.includes(words)), words).toHaveLength(1)
  })

  test('the rollout record is the table release-health.ts writes, and the halt rules are the script\'s', () => {
    const record = section('### The rollout record')
    expect(record).toContain(`${RECORD_HEADER.join('\n')}\n`)
    const watch = section('### Watch and widen')
    expect(watch).toContain('more than 1% of the users reporting')
    expect(watch).toContain('below 99.5% over the last 24 hours once at least 200 sessions are reported')
  })
})
