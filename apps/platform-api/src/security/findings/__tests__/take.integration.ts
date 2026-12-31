/**
 * One way in for every source (SCN-1): one entry for one weakness, however often, by whom and where it is found, and a state that follows what is seen.
 * Run by `bun run test:platform security/findings/__tests__/take` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CODE_FINDING_LIMITS } from '@nexgile/platform-client'
import type { IncomingFinding } from '../types.ts'
import { DAY, findingsWorld, type FindingsWorld, OURS, PLATFORM, scan, SONAR, weakFile } from './world.ts'
import { addFindings } from '../take.ts'

setDefaultTimeout(60_000)
let w: FindingsWorld
beforeAll(async () => {
  w = await findingsWorld('take')
})
beforeEach(() => w.anew())
afterAll(async () => w?.close())

const one = (more: Partial<IncomingFinding> = {}): IncomingFinding => ({ ...scan({ 'routes/orders.ts': weakFile('orders', 1) })[0]!, ...more })
const states = async () => (await w.rows()).map((row) => row.state)

describe('a finding', () => {
  test('is one entry, however often it is found', async () => {
    const files = { 'routes/orders.ts': weakFile('orders', 3), 'routes/users.ts': weakFile('users', 2) }
    const first = await w.take(scan(files))
    expect(first).toMatchObject({ found: 5, added: 5, back: 0, gone: 0, quiet: 0 })
    w.after(DAY)
    const again = await w.take(scan(files))
    expect(again).toMatchObject({ found: 5, added: 0, back: 0, gone: 0 })
    expect(again.findings.map(({ id }) => id)).toEqual(first.findings.map(({ id }) => id))
    const [row] = await w.rows()
    expect(row).toMatchObject({ kind: 'sql_injection', cwe: [89], state: 'new', severity: 'high', version: 1, path: 'routes/orders.ts', start_line: 6, told_by: 'own_scan:own_scan' })
    expect(row!.code.lines[row!.start_line - row!.code.startLine]).toContain('db.query')
    expect(await w.events(first.findings[0]!.id)).toMatchObject([{ what: 'opened', from: null, to: 'new', reason: null, details: { branch: 'main', path: 'routes/orders.ts', line: 6 } }])
    expect(w.told).toHaveLength(1)
  })

  test('of two sources is one row that names both', async () => {
    const { findings: [ours] } = await w.take([one({ description: 'Why it is weak', steps: ['Asks for 1 or 1=1', 'Gets every order'] })])
    const theirs = await w.take([{ rule: 'javascript:S3649', cwe: [943], key: 'AY1', severity: 'critical', title: 'Change this code to not construct SQL queries directly from user-controlled data.', path: './routes/orders.ts', startLine: 6, url: 'https://sonar.acme.test/issue/AY1' }], { source: SONAR })
    expect(theirs).toMatchObject({ added: 0, found: 1 })
    expect(theirs.findings[0]!.id).toBe(ours!.id)
    const [row, ...more] = await w.rows()
    expect(more).toEqual([])
    // whoever has read the code says it better than a fixed text, and how bad it is
    expect(row).toMatchObject({ title: 'A query is put together out of texts', description: 'Why it is weak', severity: 'high', cwe: [89, 943] })
    const places = [...(await w.w.t.admin`select source_name, source_key, source_url, gone_at from security_finding_places where finding_id = ${row!.id} order by source_kind`)]
    expect(places).toMatchObject([{ source_name: 'own_scan', gone_at: null }, { source_name: 'SonarQube', source_key: 'AY1', source_url: 'https://sonar.acme.test/issue/AY1', gone_at: null }])
    expect((await w.events(row!.id)).map(({ what }) => what)).toEqual(['opened', 'seen_by'])
  })

  test('gets the words of our own scan when the other scanner was first', async () => {
    await w.take([{ rule: 'S3649', severity: 'medium', title: 'SQL injection', path: 'routes/orders.ts', startLine: 6 }], { source: SONAR })
    await w.take([one({ steps: ['One', 'Two'] })])
    expect(await w.rows()).toMatchObject([{ title: 'A query is put together out of texts', steps: ['One', 'Two'], severity: 'high', told_by: 'own_scan:own_scan' }])
  })

  test('with two others on the same line is three', async () => {
    const { added } = await w.take([one(), one({ cwe: [798], title: 'A key' }), one({ cwe: [327], title: 'A weak hash' }), one({ title: 'The same once more' })])
    expect(added).toBe(3)
    expect(await w.take([one({ cwe: [327] }), one(), one({ cwe: [798] })])).toMatchObject({ found: 3, added: 0, gone: 0 })
  })

  test('keeps only the first signs of a key, in every text and in the print', async () => {
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('')
    const lines = ['const mail = connect({', `  key: '${key}',`, '})']
    await w.take([{ cwe: [798], severity: 'high', title: `Key ${key} in a test file`, description: `It is ${key}`, steps: [`Uses ${key}`], proposal: `Remove ${key}`, rule: `secret ${key}`, path: 'test/mail.ts', startLine: 2, code: { startLine: 1, lines }, key: `at ${key}`, dependency: { ecosystem: 'npm', name: `from ${key}`, version: key, fixedIn: key }, advisories: [key] }], { source: { kind: 'scanner', name: `Tool ${key}`, ref: key } })
    const everything = JSON.stringify([await w.rows(), await w.w.t.admin`select * from security_finding_places`, await w.w.t.admin`select * from security_finding_events`, await w.w.t.admin`select * from security_takes`, await w.w.t.admin`select * from audit_events where action = 'security.findings_taken'`])
    expect(everything).toContain('AKIA…')
    expect(everything).not.toContain('QWERTY')
  })

  test('shows names as they were typed, and is cut where it is too long', async () => {
    const path = `src/größe/العربية/<b>🙂</b>/${'n'.repeat(200)}.ts`
    await w.take([one({ path, title: `<b>Größe</b> 🙂 ${'ä'.repeat(400)}`, description: 'x\u0000y' })])
    const [row] = await w.rows()
    expect(row!.path).toBe(path)
    expect([...row!.title]).toHaveLength(300)
    expect(row!.title.startsWith('<b>Größe</b> 🙂 ä')).toBe(true)
    await expect(w.take([one({ path: '../../etc/passwd', startLine: null, code: null, title: 'Outside' })])).resolves.toMatchObject({ added: 1 })
    expect((await w.rows()).at(-1)!.path).toBeNull()
  })
})

describe('the same weak place is known again', () => {
  const files = { 'routes/orders.ts': weakFile('orders', 4) }
  const before = async () => (await w.take(scan(files))).findings.map(({ id }) => id)

  test('when its lines move', async () => {
    const ids = await before()
    const { findings } = await w.take(scan({ 'routes/orders.ts': ['// one', '// two', ...files['routes/orders.ts']] }))
    expect(findings.map(({ id }) => id)).toEqual(ids)
    expect((await w.rows())[0]).toMatchObject({ start_line: 8, state: 'new' })
  })

  test('when its file has another name, and the history says so', async () => {
    const ids = await before()
    const { findings, gone } = await w.take(scan({ 'web/orders-page.ts': files['routes/orders.ts'] }))
    expect([findings.map(({ id }) => id), gone]).toEqual([ids, 0])
    expect((await w.events(ids[0]!)).at(-1)).toMatchObject({ what: 'moved', details: { fromPath: 'routes/orders.ts', toPath: 'web/orders-page.ts' } })
  })

  test('when one block moves to another file, with what somebody said about it', async () => {
    const ids = await before()
    await w.w.t.admin`update security_findings set state = 'confirmed', open_state = 'confirmed' where id = ${ids[2]!}`
    const lines = files['routes/orders.ts']
    const { findings } = await w.take(scan({ 'routes/orders.ts': [...lines.slice(0, 17), ...lines.slice(24)], 'lib/moved.ts': [`import x from 'y'`, 'export const nothing = 1', '', ...lines.slice(17, 24)] }))
    const moved = (await w.rows()).find((row) => row.path === 'lib/moved.ts')
    expect(moved).toMatchObject({ id: ids[2], state: 'confirmed' })
    expect(findings.map(({ id }) => id).sort()).toEqual([...ids].sort())
  })

  test('but a copy of it is a new one', async () => {
    const ids = await before()
    const { added, findings } = await w.take(scan({ ...files, 'copy.ts': files['routes/orders.ts'] }))
    expect(added).toBe(4)
    expect(findings.slice(0, 4).map(({ id }) => id)).toEqual(ids)
  })
})

describe('what is not there any more', () => {
  test('is repaired after a look at the whole place, and open again when it is back', async () => {
    const files = { 'a.ts': weakFile('a', 1), 'b.ts': weakFile('b', 1) }
    const { findings } = await w.take(scan(files))
    await w.w.t.admin`update security_findings set state = 'confirmed', open_state = 'confirmed' where id = ${findings[0]!.id}`
    w.after(DAY)
    expect(await w.take(scan({ 'b.ts': files['b.ts'] }))).toMatchObject({ gone: 1, added: 0 })
    expect(await states()).toEqual(['repaired', 'new'])
    w.after(DAY)
    w.told.length = 0
    const back = await w.take(scan(files))
    expect(back).toMatchObject({ back: 1, added: 0 })
    // as what it was before
    expect(await states()).toEqual(['confirmed', 'new'])
    expect((await w.rows())[0]).toMatchObject({ closed_at: null })
    expect((await w.events(findings[0]!.id)).map(({ what, from, to }) => [what, from, to])).toEqual([['opened', null, 'new'], ['state', 'confirmed', 'repaired'], ['state', 'repaired', 'confirmed']])
    expect(w.told).toMatchObject([{ findings: [{ id: findings[0]!.id }] }])
  })

  test('stays open after a look that ended half way, and outside of what was looked at', async () => {
    const files = { 'shop/a.ts': weakFile('a', 1), 'shopping/b.ts': weakFile('b', 1) }
    await w.take(scan(files))
    w.after(DAY)
    expect(await w.take([], { whole: null })).toMatchObject({ gone: 0 })
    expect(await w.take([], { whole: { areas: ['speed'] } })).toMatchObject({ gone: 0 })
    expect(await w.take([], { whole: { areas: ['security'], paths: ['other/'] } })).toMatchObject({ gone: 0 })
    expect(await states()).toEqual(['new', 'new'])
    // a folder is not every one whose name begins like it
    expect(await w.take([], { whole: { areas: ['security'], paths: ['shop'] } })).toMatchObject({ gone: 1 })
    expect(await states()).toEqual(['repaired', 'new'])
  })

  test('stays open as long as another source or another branch still has it', async () => {
    await w.take([one()])
    await w.take([one()], { source: SONAR })
    await w.take([one()], { branch: 'release/1' })
    w.after(DAY)
    await w.take([])
    expect(await states()).toEqual(['new'])
    await w.take([], { source: SONAR })
    expect(await states()).toEqual(['new'])
    await w.take([], { branch: 'release/1' })
    expect(await states()).toEqual(['repaired'])
  })

  test('is not opened again by a report about older code, and what is newer is not closed by one', async () => {
    const old = new Date(w.w.clock.now)
    await w.take([one()])
    w.after(DAY)
    await w.take([])
    expect(await states()).toEqual(['repaired'])
    w.after(DAY)
    expect(await w.take([one()], { seenAt: old })).toMatchObject({ added: 0, back: 0 })
    // from a source that had not seen it before too
    expect(await w.take([one()], { seenAt: old, source: SONAR })).toMatchObject({ added: 0, back: 0 })
    expect(await states()).toEqual(['repaired'])
    await w.take([one({ path: 'new.ts', code: null, startLine: 3 })])
    expect(await w.take([], { seenAt: old })).toMatchObject({ gone: 0 })
    expect(await states()).toEqual(['repaired', 'new'])
  })

  test('of what is no problem or accepted stays what somebody said, on every branch', async () => {
    const { findings: [found] } = await w.take([one()])
    await w.w.t.admin`update security_findings set state = 'not_a_problem', state_reason = 'Only numbers' where id = ${found!.id}`
    const elsewhere = await w.take([one()], { branch: 'feature/x' })
    expect(elsewhere).toMatchObject({ quiet: 1, added: 0, findings: [{ id: found!.id, isQuiet: true, state: 'not_a_problem' }] })
    await w.take([])
    expect(await w.rows()).toMatchObject([{ state: 'not_a_problem', state_reason: 'Only numbers' }])
    expect(w.told).toHaveLength(1)
  })
})

describe('a package with a known weakness', () => {
  const lodash = (more: Partial<IncomingFinding> = {}): IncomingFinding => ({
    severity: 'high', title: 'lodash 4.17.15 with a known weakness', path: 'package-lock.json', dependency: { ecosystem: 'npm', name: 'lodash', version: '4.17.15', fixedIn: '4.17.21' }, advisories: ['CVE-2021-23337', 'GHSA-35jh-r3h4-6jhm'], ...more,
  })
  test('is one entry for two sources, by its advisory', async () => {
    await w.take([lodash()], { source: { kind: 'scanner', name: 'One' } })
    expect(await w.take([lodash({ path: 'package.json', advisories: ['GHSA-35jh-r3h4-6jhm'] })], { source: { kind: 'scanner', name: 'Two' } })).toMatchObject({ added: 0 })
    expect(await w.rows()).toMatchObject([{ kind: 'vulnerable_dependency', group_key: 'package:npm:lodash', advisories: ['CVE-2021-23337', 'GHSA-35jh-r3h4-6jhm'] }])
    // another advisory for the same package, and the same package in another folder
    expect(await w.take([lodash({ advisories: ['CVE-2020-8203'] }), lodash({ path: 'admin/package-lock.json' })], { source: { kind: 'scanner', name: 'Two' }, whole: null })).toMatchObject({ added: 2 })
  })
})

describe('taking in', () => {
  test('the same report twice at the same moment makes one entry for each', async () => {
    const findings = scan({ 'a.ts': weakFile('a', 20) })
    const taken = await Promise.all([w.take(findings), w.take(findings), w.take(findings)])
    expect(taken.map(({ added }) => added).sort((a, b) => a - b)).toEqual([0, 0, 20])
    expect(await w.rows()).toHaveLength(20)
  })

  test('is refused while the switch is off, for a repository of another organisation, an import and one that is gone', async () => {
    const take = (repositoryId: string, isOn = true) => w.w.t.db.withOrg(w.org, (tx) => addFindings(tx, { ...w.env, isOn: () => isOn }, PLATFORM, { repositoryId, branch: 'main', seenAt: new Date(w.w.clock.now), source: OURS, whole: null, findings: [one()] }), { name: 'test.refused' })
    await expect(take(w.repository, false)).rejects.toMatchObject({ code: 'feature_disabled' })
    await expect(take(await w.newRepository('globex/other', { orgId: w.ctx.orgB.id }))).rejects.toMatchObject({ code: 'not_found' })
    await expect(take(await w.newRepository('acme/imported', { provider: 'import' }))).rejects.toMatchObject({ code: 'not_found' })
    await w.w.t.admin`update repositories set removed_at = now() where id = ${w.repository}`
    await expect(take(w.repository)).rejects.toMatchObject({ code: 'not_found' })
    expect(await w.rows()).toEqual([])
  })

  test('is refused as a whole when it is more than one take-in holds', async () => {
    await expect(w.take(Array.from({ length: CODE_FINDING_LIMITS.perTake + 1 }, (_, i) => one({ path: `src/${i}.ts` })))).rejects.toMatchObject({ code: 'limit_reached' })
    expect(await w.rows()).toEqual([])
  })

  test('changes nothing when it breaks off', async () => {
    await w.take([one()])
    const broken = w.w.t.db.withOrg(w.org, async (tx) => {
      await addFindings(tx, { ...w.env, tell: async () => { throw new Error('away') } }, PLATFORM, { repositoryId: w.repository, branch: 'main', seenAt: new Date(w.w.clock.now), source: OURS, whole: { areas: ['security'] }, findings: scan({ 'b.ts': weakFile('b', 2) }) })
    }, { name: 'test.broken' })
    await expect(broken).rejects.toThrow('away')
    expect(await states()).toEqual(['new'])
  })

  test('10,000 at once takes seconds, not minutes, and so does the second time', async () => {
    const files = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`src/f${i}.ts`, weakFile(`f${i}x`, 50)]))
    const findings = scan(files)
    expect(findings).toHaveLength(10_000)
    for (const expected of [10_000, 0]) {
      const started = performance.now()
      expect((await w.take(findings)).added).toBe(expected)
      expect(performance.now() - started).toBeLessThan(25_000)
    }
  })
})

/** Numbers that say the same thing each time. */
function dice(seed: number): (sides: number) => number {
  let s = seed
  return (sides) => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((s / 2_147_483_648) * sides)
  }
}
const formatted = (lines: readonly string[]): string[] =>
  lines.flatMap((line) => {
    const wide = line.replace(/'/g, '"').replace(/^( *)/, '$1$1').replace(/([^{,\s(])$/, '$1;')
    const query = /^(\s*)(const rows = await db\.query\()(.*)\)(;?)$/.exec(wide)
    return query ? [`${query[1]}${query[2]}`, `${query[1]}  ${query[3]},`, `${query[1]})${query[4]}`] : [wide]
  })

describe('measured (the evaluation table of #2356)', () => {
  test('300 findings in a repository that changes between 20 scans: none twice', async () => {
    const roll = dice(7)
    const files: Record<string, string[]> = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`src/part${i % 5}/file${i}.ts`, weakFile(`file${i}x`, 10)]))
    const { findings } = await w.take(scan(files))
    expect(findings).toHaveLength(300)
    for (let round = 0; round < 20; round++) {
      w.after(DAY)
      for (let change = 0; change < 6; change++) {
        const names = Object.keys(files)
        const name = names[roll(names.length)]!
        const lines = files[name]!
        const kind = roll(3)
        if (kind === 0) lines.splice(roll(3), 0, ...Array.from({ length: 1 + roll(20) }, (_, i) => `// a note ${round}-${change}-${i}`))
        else if (kind === 1) {
          delete files[name]
          files[`src/moved${roll(5)}/r${round}c${change}.ts`] = lines
        } else {
          // a function goes to another file
          const at = lines.findIndex((line, i) => i > 5 && line.startsWith('export async function'))
          const block = at < 0 ? [] : lines.splice(at, 7)
          const others = Object.keys(files).filter((other) => other !== name)
          files[others[roll(others.length)]!]!.push(...block)
        }
      }
      const found = scan(files)
      expect(found).toHaveLength(300)
      const taken = await w.take(found)
      expect({ round, added: taken.added, gone: taken.gone }).toEqual({ round, added: 0, gone: 0 })
    }
    const rows = await w.rows()
    console.info(`measured: ${rows.length - 300} doubles after 20 scans of 300 findings`)
    expect(rows).toHaveLength(300)
    expect(rows.every((row) => row.state === 'new')).toBe(true)
  })

  test('200 findings whose lines move, whose files have other names and whose code is formatted, all at once: fewer than 2 % lose their state', async () => {
    const files = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`src/file${i}.ts`, weakFile(`file${i}x`, 10)]))
    const { findings } = await w.take(scan(files))
    await w.w.t.admin`update security_findings set state = 'not_a_problem', state_reason = 'It holds only numbers' where repository_id = ${w.repository}`
    w.after(DAY)
    const changed = Object.fromEntries(Object.entries(files).map(([name, lines], i) => [i % 3 === 0 ? name.replace('src/file', 'lib/other') : name, [...Array.from({ length: i }, (_, n) => `// ${n}`), ...(i % 2 === 0 ? formatted(lines) : lines)]]))
    const taken = await w.take(scan(changed))
    expect(taken.found).toBe(200)
    const lost = taken.findings.filter(({ state }) => state !== 'not_a_problem').length
    console.info(`measured: ${lost} of 200 findings lost their state (${(lost / 2).toFixed(1)} %)`)
    expect(lost).toBeLessThan(4)
    expect(new Set(taken.findings.map(({ id }) => id)).size).toBe(200)
    expect(findings).toHaveLength(200)
  })
})
