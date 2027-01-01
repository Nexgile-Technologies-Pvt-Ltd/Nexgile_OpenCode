/** One entry of the open database (SCN-4): what is kept of it, and how bad it is. */
import { describe, expect, test } from 'bun:test'
import { isWeak } from '@nexgile/shared/package-versions'
import { cvss3, readAdvisory } from '../advisory.ts'

const entry = (more: Record<string, unknown> = {}) => JSON.stringify({
  schema_version: '1.7.3', id: 'GHSA-2222-3333-4444', published: '2026-01-06T21:14:00Z', modified: '2026-01-07T00:00:00Z', aliases: ['CVE-2026-1234', 'GHSA-2222-3333-4444', 7], summary: 'A made-up\n weakness',
  affected: [{ package: { ecosystem: 'npm', name: 'left-stream' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '2.0.0' }, { fixed: '2.4.1' }] }] }], ...more,
})
const read = (more?: Record<string, unknown>) => readAdvisory('npm', entry(more))!

test('what is kept', () => {
  expect(read()).toEqual({
    id: 'GHSA-2222-3333-4444', isWithdrawn: false, aliases: ['CVE-2026-1234'], severity: null, isMalicious: false, summary: 'A made-up weakness', publishedAt: '2026-01-06T21:14:00.000Z', modifiedAt: '2026-01-07T00:00:00.000Z',
    packages: [{ key: 'left-stream', name: 'left-stream', weak: { versions: [], ranges: [[{ introduced: '2.0.0' }, { fixed: '2.4.1' }]] } }],
  })
  expect(read({ withdrawn: '2026-02-01T00:00:00Z' }).isWithdrawn).toBe(true)
  expect([read({ summary: undefined, details: '# Title\n\nThe first line.\nMore' }).summary, read({ summary: undefined, details: undefined }).summary, read({ summary: 'x'.repeat(1_000) }).summary.length]).toEqual(['The first line.', '', 300])
})
test('only the packages of this system, each once, with what every part says of it', () => {
  const affected = [
    { package: { ecosystem: 'npm', name: 'a' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.0.0' }] }] },
    { package: { ecosystem: 'npm', name: 'a' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '2.0.0' }, { last_affected: '2.5.0' }] }], versions: ['0.5.0', '3.0.1'] },
    { package: { ecosystem: 'PyPI', name: 'a' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] },
    { package: { ecosystem: 'npm', name: 'b' }, ranges: [{ type: 'GIT', events: [{ introduced: '0' }] }] },
    { package: { ecosystem: 'npm' } },
  ]
  const { packages } = read({ affected })
  expect(packages.map(({ name }) => name)).toEqual(['a'])
  // what the list names beyond the ranges
  expect(packages[0]!.weak.versions).toEqual(['3.0.1'])
  expect(['0.9.0', '1.0.0', '2.5.0', '2.5.1', '3.0.1'].map((version) => isWeak('npm', version, packages[0]!.weak))).toEqual([true, false, true, false, true])
})
test('what is no entry', () => {
  for (const text of ['', 'null', '[]', '{', '{"id":7}', '{"id":"no number"}', `{"id":"GHSA-${'x'.repeat(200)}"}`]) expect([text.slice(0, 20), readAdvisory('npm', text)]).toEqual([text.slice(0, 20), null])
})
test('a name with signs that turn the writing around, and lines', () => {
  expect(read({ summary: 'a\u202eb\u0000c\u2067d' }).summary).toBe('a b c d')
})
describe('how bad it is', () => {
  test('the word of the database, then the number, then nothing', () => {
    expect(['CRITICAL', 'High', 'MODERATE', 'MEDIUM', 'LOW', 'UNKNOWN'].map((severity) => read({ database_specific: { severity } }).severity)).toEqual(['critical', 'high', 'medium', 'medium', 'low', null])
    const score = (vector: string) => read({ severity: [{ type: 'CVSS_V3', score: vector }] }).severity
    expect([score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N'), score('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N'), score('CVSS:3.0/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N'), score('nonsense')]).toEqual(['critical', 'high', 'medium', 'low', null])
    expect(read({ database_specific: { severity: 'LOW' }, severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] }).severity).toBe('low')
  })
  test('a package that was made to do harm is as bad as it gets', () => {
    for (const more of [{ id: 'MAL-2026-12' }, { aliases: ['MAL-2026-12'] }, { database_specific: { cwe_ids: ['CWE-506'], severity: 'LOW' } }]) expect(read(more)).toMatchObject({ isMalicious: true, severity: 'critical' })
  })
  test('a note that nobody looks after a package any more is no hole', () => {
    const affected = [{ package: { ecosystem: 'npm', name: 'a' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }] }], database_specific: { informational: 'unmaintained' } }]
    expect(read({ affected }).severity).toBe('low')
  })
  // https://www.first.org/cvss/v3.1/examples, and two in which the last tenth is a matter of how a computer counts
  test.each([
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1], ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:L/A:N', 6.4], ['CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N', 3.1], ['CVSS:3.1/AV:L/AC:L/PR:H/UI:N/S:U/C:L/I:L/A:L', 4.2],
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:C/C:H/I:H/A:H', 9.9], ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N', 7.5], ['CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', 10], ['CVSS:3.1/AV:P/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0],
    ['CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N', 7.4], ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/E:P', 9.8], ['CVSS:4.0/AV:N', null], ['CVSS:3.1/AV:N/AC:L', null], ['CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', null],
  ])('%s is %p', (vector, score) => {
    expect(cvss3(vector)).toBe(score)
  })
})
