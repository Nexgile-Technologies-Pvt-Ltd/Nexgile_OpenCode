import { describe, expect, test } from 'bun:test'
import type { ReviewFinding } from '@nexgile/spec-model/agent-jobs-review'
import { parsePatch } from '../diff.ts'
import { alike, extractAround, fileOf, isClosedBefore, isSame, newFindings, settleFinding, type FindingKey, type SettledFinding } from '../findings.ts'
import { maskWith, secretsIn } from '../secrets.ts'

/** Made up, and written in pieces: the check of a repository for keys takes it for a real one. */
const KEY = ['sk', 'proj', 'abcdefghijklmnopqrstuvwxyz'].join('-')
const hunks = parsePatch(['@@ -10,3 +10,5 @@', ' function a(user?: User) {', '+  const name = user.name', `+  const key = "${KEY}"`, '-  return ""', '+  return name', ' }'].join('\n'))
const files = [
  { path: 'src/user/name.ts', previousPath: 'src/name.ts', hunks },
  { path: 'src/other.ts', previousPath: null, hunks: [] },
]
const said = (o: Partial<ReviewFinding> = {}): ReviewFinding => ({
  file: 'src/user/name.ts', line: 11, endLine: null, code: '  const name = user.name', severity: 'must', category: 'correctness', certainty: 'sure', title: 'A missing user crashes', reason: 'user may be undefined', failure: 'a() throws', suggestion: '  const name = user?.name ?? ""', kind: null, rule: null, ...o,
})
const settle = (o: Partial<ReviewFinding> = {}, isNew = () => true, mask = maskWith([])) => settleFinding(said(o), files, mask, isNew)
const settled = (o: Partial<ReviewFinding> = {}): SettledFinding => {
  const f = settle(o)
  if (typeof f === 'string') throw new Error(f)
  return f
}

describe('settleFinding', () => {
  test('a finding with its place, its lines and its proposed change', () => {
    expect(settled()).toMatchObject({ path: 'src/user/name.ts', place: { side: 'new', line: 11, startLine: null }, code: '  const name = user.name', suggestion: '  const name = user?.name ?? ""' })
  })

  test('the file under its name before, with a diff prefix, or by its end', () => {
    expect(settled({ file: 'src/name.ts' }).path).toBe('src/user/name.ts')
    expect(settled({ file: 'b/src/user/name.ts' }).path).toBe('src/user/name.ts')
    expect(settled({ file: 'user/name.ts' }).path).toBe('src/user/name.ts')
    expect(fileOf([{ path: 'a/x.ts', previousPath: null }, { path: 'b/x.ts', previousPath: null }], 'x.ts')).toBeNull()
  })

  test('outside the difference: kept without a place and without a proposed change', () => {
    expect(settled({ file: 'src/checkout.ts', line: 88, code: 'a()' })).toMatchObject({ path: 'src/checkout.ts', place: null, saidLine: 88, code: 'a()', suggestion: null })
    expect(settled({ line: 400, code: 'nothing like it' })).toMatchObject({ place: null, saidLine: 400 })
  })

  test('a path that leaves the repository is no file', () => {
    expect(settle({ file: '../../etc/passwd' })).toBe('no_file')
    expect(settle({ file: 'a\nb' })).toBe('no_file')
  })

  test('a line that an earlier review read has no finding again', () => {
    expect(settle({}, () => false)).toBe('old_line')
  })

  test('no proposed change for a line that went, for the same text, or when the range is not what was named', () => {
    expect(settled({ line: 11, code: '  return ""' })).toMatchObject({ place: { side: 'old', line: 11 }, suggestion: null })
    expect(settled({ suggestion: '  const name = user.name' }).suggestion).toBeNull()
    expect(settled({ endLine: 60 }).suggestion).toBeNull()
    expect(settled({ endLine: 12, suggestion: 'x' })).toMatchObject({ place: { startLine: 11, line: 12 }, suggestion: null })
    expect(settled({ line: 13, code: '  return name', suggestion: '' }).suggestion).toBe('')
  })

  test('a key in the code shows only its first signs, wherever the answer repeats it', () => {
    const f = settled({ line: 12, code: `  const key = "${KEY}"`, title: `The key ${KEY} is public`, suggestion: `  const key = "${KEY}2"` })
    expect(JSON.stringify(f)).not.toContain('abcdefghijklm')
    expect(f.title).toBe('The key sk-[REDACTED] is public')
    expect(f.suggestion).toBeNull()
  })
})

describe('secrets', () => {
  const mask = (path: string, text: string) => maskWith(secretsIn([{ path, text }]))

  test('a password that the code holds is taken out of a sentence about it', () => {
    expect(mask('a.ts', 'const dbPassword = "Sommer2026!"')('The password Sommer2026! stands in line 4')).toBe('The password [REDACTED] stands in line 4')
    expect(mask('.env', 'DB_PASSWORD=hunter2x\nPORT=8080')('hunter2x and 8080')).toBe('[REDACTED] and 8080')
    expect(mask('values.yaml', 'adminPassword: geheim99')('it is geheim99')).toBe('it is [REDACTED]')
    expect(mask('a.py', `client(api_key='A1b2C3d4E5f6G7h8I9j0K1l2')`)('A1b2C3d4E5f6G7h8I9j0K1l2')).toBe('A1b2[REDACTED]') // gitleaks:allow: a test value, not a secret (OPS-05)
  })

  test('types, names and placeholders are none', () => {
    const text = 'function login(token: string, password: string) { if (password === input.password) return secret("${DB_PASSWORD}") }\nconst label = { password: "Your password must have twelve signs" }'
    expect(secretsIn([{ path: 'a.ts', text }])).toEqual([])
    expect(maskWith([])(text)).toBe(text)
    expect(secretsIn([{ path: 'a.yaml', text: 'password: ${DB_PASSWORD}\ntoken: null\nsecret: {{ .Values.secret }}' }])).toEqual([])
  })

  test('a private key block, a token in an address, a short word only as a whole', () => {
    const key = ['-----BEGIN PRIVATE', ' KEY-----\nMIIBVgIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE', ' KEY-----'].join('')
    expect(maskWith([])(`see ${key} there`)).toBe('see -----BEGIN PRIVATE KEY-----[REDACTED] there')
    expect(mask('a.pem', key)('MIIBVgIBADANBgkqhkiG9w0BAQEFAASC')).toBe('MIIB[REDACTED]')
    expect(maskWith([])('postgres://app:Winter77@db/shop')).toBe('postgres://app:[REDACTED]@db/shop')
    expect(maskWith(['admin'])('admin is not administrator')).toBe('[REDACTED] is not administrator')
  })

  test('a hostile line takes no time', () => {
    const at = performance.now()
    secretsIn([{ path: 'a.env', text: `${'password'.repeat(20_000)}\n${'token = "'.repeat(20_000)}\n${'a'.repeat(200_000)}` }])
    maskWith([])('-'.repeat(200_000) + 'a-'.repeat(100_000))
    expect(performance.now() - at).toBeLessThan(2_000)
  })
})

describe('the same finding again', () => {
  const key = (o: Partial<FindingKey> = {}): FindingKey => ({ path: 'src/a.ts', anchor: 'A', category: 'correctness', title: 'A basket without a voucher crashes', kind: null, ...o })

  test('on the same line in other words, or elsewhere in the file with the same words', () => {
    expect(isSame(key(), key({ title: 'Crash when the voucher is missing in the basket' }))).toBe(true)
    expect(isSame(key(), key({ anchor: 'B' }))).toBe(true)
    expect(isSame(key(), key({ path: 'src/b.ts' }))).toBe(false)
  })

  test('two different mistakes on one line stay two', () => {
    expect(isSame(key(), key({ title: 'The sum is rounded twice', category: 'correctness' }))).toBe(false)
    expect(isSame(key(), key({ title: 'Anybody may read this order', category: 'security' }))).toBe(false)
  })

  test('what a person closed does not come back on that line, whatever words it has', () => {
    expect(isClosedBefore(key({ title: 'Undefined is read here' }), key())).toBe(true)
    expect(isClosedBefore(key({ title: 'Anybody may read this order', category: 'security' }), key())).toBe(false)
  })

  test('takes out double, known and closed ones', () => {
    const f = (o: Partial<FindingKey>) => ({ ...settled(), ...key(o) })
    const r = newFindings(
      [f({}), f({ title: 'A basket without voucher crashes' }), f({ anchor: 'C', title: 'Rounded twice' }), f({ anchor: 'D', title: 'The file is never closed', category: 'errors' })],
      [key({ anchor: 'C', title: 'It is rounded twice here' })],
      [key({ anchor: 'D', title: 'Handle leaks', category: 'errors' })],
    )
    expect(r.kept).toHaveLength(1)
    expect(r.dropped).toEqual(['twice', 'known', 'closed'])
  })

  test('alike', () => {
    expect(alike('The user is missing', 'the USER is missing!')).toBe(1)
    expect(alike('', '')).toBe(1)
    expect(alike('abc', '')).toBe(0)
  })
})

test('the extract for the second look has the lines around the place', () => {
  expect(extractAround(hunks, { side: 'new', line: 13, startLine: null }, 1)).toBe('   11 -   return ""\n   13 +   return name\n   14   }')
  expect(extractAround(hunks, { side: 'new', line: 99, startLine: null })).toBe('')
})
