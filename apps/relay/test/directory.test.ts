/**
 * SRC-10 (#913): the company's directory over LDAP, against a made-up one whose bytes are written by other code
 * (apps/platform-api/test/fakes/fake-directory.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeDirectory, serveDirectory, type DirectoryServer, type FakeDirectory } from '../../platform-api/test/fakes/fake-directory.ts'
import { createRunnerCa } from '../../platform-api/src/modules/runners/providers/runner-ca.ts'
import { COMPANY, type SourceGroup } from '@nexgile/document-systems/readers'
import { directoryOf, idOfSid, type Directory } from '../src/directory.ts'
import { hostEntryOf, HostNotListed } from '../src/hosts.ts'

const PASSWORD = 'Made-up-Pass-1'
const certificateOf = (host: string) => {
  const { certPem, keyPem } = createRunnerCa({ commonName: host, ca: false, keyUsage: null })
  return { certificate: certPem, privateKey: keyPem }
}
const tls = certificateOf('localhost')
let fake: FakeDirectory
let always: DirectoryServer
let start: DirectoryServer
const open: Directory[] = []

beforeAll(async () => {
  fake = createFakeDirectory()
  fake.accounts.set('CORP\\svc-relay', PASSWORD)
  ;[always, start] = [await serveDirectory(fake, { tls, way: 'always' }), await serveDirectory(fake, { tls, way: 'start' })]
})
afterAll(async () => {
  await always.stop()
  await start.stop()
})
beforeEach(async () => {
  for (const d of open.splice(0)) await d.close()
  fake.entries.length = 0
  for (const s of [always, start]) Object.assign(s, { searches: 0, inClear: 0, signedIn: [] })
})

const at = 1_800_000_000_000
function directory(server: DirectoryServer = always, over: { password?: string | { env: string } | { file: string }; ca?: string[]; hosts?: string[]; address?: string } = {}): Directory {
  const found = directoryOf({ address: over.address ?? server.url, base: fake.base, account: 'CORP\\svc-relay', password: over.password ?? PASSWORD }, (over.hosts ?? [`localhost:${server.port}`]).map((h) => hostEntryOf(h)!), { ca: over.ca ?? [tls.certificate], now: () => at })
  open.push(found)
  return found
}
const sid = (number: number) => `${fake.domainSid}-${number}`
const groupOf = (number: number, name: string | null = null): SourceGroup => ({ kind: 'group', externalId: idOfSid(sid(number)), name })

describe('signing in', () => {
  test('over TLS from the start, and once for many questions at the same time', async () => {
    fake.person('ada', 1101)
    const from = directory()
    expect(await Promise.all(Array.from({ length: 10 }, () => from.find(sid(1101))))).toHaveLength(10)
    expect(always.signedIn).toEqual(['CORP\\svc-relay'])
  })

  test('over ldap:// only after the connection is encrypted', async () => {
    fake.person('ada', 1101)
    expect(await directory(start).find(sid(1101))).toMatchObject({ address: 'ada@example.test' })
    expect([start.inClear, start.signedIn.length]).toEqual([0, 1])
  })

  test('no password is sent to a server whose certificate is not trusted', async () => {
    for (const server of [always, start]) {
      expect(await directory(server, { ca: [certificateOf('localhost').certificate] }).check().catch((err: { code: string }) => err.code)).toBe('unavailable')
      // the certificate is another host's
      expect(await directory(server, { address: server.url.replace('localhost', '127.0.0.1'), hosts: [`127.0.0.1:${server.port}`] }).check().catch((err: { code: string }) => err.code)).toBe('unavailable')
      expect([server.signedIn, server.inClear]).toEqual([[], 0])
    }
  })

  test('a host that the list does not name is not called', async () => {
    const from = directory(always, { hosts: ['localhost', 'dc.example.test'] })
    await expect(from.check()).rejects.toBeInstanceOf(HostNotListed)
    await expect(from.find(sid(1101))).rejects.toBeInstanceOf(HostNotListed)
    expect(always.signedIn).toEqual([])
  })

  test('a wrong password, and one that is not where the file says, are no empty directory', async () => {
    fake.person('ada', 1101)
    await expect(directory(always, { password: 'wrong' }).find(sid(1101))).rejects.toMatchObject({ code: 'unavailable' })
    await expect(directory(always, { password: { env: 'NO_SUCH_NAME_913' } }).find(sid(1101))).rejects.toMatchObject({ code: 'unavailable' })
  })

  test('a new password in its file works at the next sign-in, without a restart', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'relay-secret-'))
    const file = join(folder, 'password')
    writeFileSync(file, 'old\n')
    const from = directory(always, { password: { file } })
    await expect(from.check()).rejects.toMatchObject({ code: 'unavailable' })
    writeFileSync(file, `${PASSWORD}\r\n`)
    await from.check()
    rmSync(folder, { recursive: true })
  })

  test('many questions over one connection', async () => {
    fake.person('ada', 1101)
    const from = directory()
    for (let i = 0; i < 40; i++) expect((await Promise.all(Array.from({ length: 10 }, () => from.find(sid(1101))))).every((p) => p !== null)).toBe(true)
    expect([always.signedIn.length, always.searches]).toEqual([1, 400])
  })

  test('again after the server ended the connection', async () => {
    fake.person('ada', 1101)
    const from = directory()
    expect(await from.find(sid(1101))).not.toBeNull()
    always.drop()
    await Bun.sleep(50)
    expect(await from.find(sid(1101))).not.toBeNull()
    expect(always.signedIn).toHaveLength(2)
  })
})

describe('who somebody is', () => {
  test('a person by their address and sign-in name; a group by its name', async () => {
    fake.person('ada', 1101, { mail: 'Ada.Example@example.test' })
    fake.group('Odd, group (x) *', 1201)
    const from = directory()
    expect(await from.find(sid(1101))).toEqual({ kind: 'person', externalId: `sid:${sid(1101)}`, address: 'Ada.Example@example.test', signIn: 'ada@corp.example.test' })
    expect(await from.find(sid(1201))).toEqual({ kind: 'group', externalId: `sid:${sid(1201)}`, name: 'Odd, group (x) *' })
    expect(await from.find(sid(9999))).toBeNull()
  })

  test('an account that is turned off, one without an address and a computer are nobody', async () => {
    fake.person('off', 1101, { off: true })
    fake.person('nomail', 1102, { mail: null })
    fake.person('PC01$', 1103, { computer: true })
    const from = directory()
    expect(await from.find(sid(1101))).toMatchObject({ address: null, signIn: null })
    expect(await from.find(sid(1102))).toMatchObject({ address: null, signIn: 'nomail@corp.example.test' })
    expect(await from.find(sid(1103))).toMatchObject({ address: null, signIn: null })
  })

  test('nothing is asked for what is no SID', async () => {
    const from = directory()
    for (const other of ['', 'S-1-5', '*', 'S-1-5-21-1)(objectClass=*', `${sid(1101)}*`]) expect(await from.find(other)).toBeNull()
    expect(always.searches).toBe(0)
  })

  test('by name: the domain in front, the name alone, an address; the same name twice is nobody', async () => {
    fake.person('ada', 1101, { mail: 'a.example@example.test' })
    fake.group('Plant (Ulm)', 1201)
    const from = directory()
    for (const name of ['CORP\\ada', 'ada', 'ADA', 'a.example@example.test', 'ada@corp.example.test']) expect([name, await from.named(name)]).toMatchObject([name, { kind: 'person' }])
    expect(await from.named('CORP\\Plant (Ulm)')).toMatchObject({ kind: 'group', name: 'Plant (Ulm)' })
    // what has a meaning in a filter has none in a name
    for (const name of ['*', 'CORP\\*', 'a*', 'ada)(objectClass=*', '', 'CORP\\', 'CORP\\nobody']) expect([name, await from.named(name)]).toEqual([name, null])
    fake.person('ada', 1102, { mail: 'other@example.test' })
    expect(await from.named('ada')).toBeNull()
  })
})

describe('who is in a group', () => {
  test('its people and the groups in it, which are asked for in turn', async () => {
    const [ada, ben, off] = [fake.person('ada', 1101), fake.person('ben', 1102), fake.person('off', 1103, { off: true })]
    const inner = fake.group('Night shift', 1202, [ben])
    fake.group('Engineers', 1201, [ada, inner, off])
    const from = directory()
    const read = await from.members(groupOf(1201))
    expect(read).toMatchObject({ name: 'Engineers', readAt: new Date(at) })
    expect(read.members).toEqual([
      { kind: 'person', externalId: `sid:${sid(1101)}`, address: 'ada@example.test', signIn: 'ada@corp.example.test' },
      { kind: 'person', externalId: `sid:${sid(1103)}`, address: null, signIn: null },
      { kind: 'group', externalId: `sid:${sid(1202)}`, name: 'Night shift' },
    ])
    expect((await from.members(groupOf(1202))).members).toHaveLength(1)
  })

  test('also those whose primary group it is, and of this domain only', async () => {
    fake.person('ada', 1101, { primaryGroup: 1201 })
    fake.group('Engineers', 1201)
    const other = fake.person('zoe', 1105, { primaryGroup: 1201 })
    other.sid = 'S-1-5-21-9-9-9-1105'
    expect((await directory().members(groupOf(1201))).members).toMatchObject([{ address: 'ada@example.test' }])
  })

  test('of a group whose name has every character that has a meaning', async () => {
    const ada = fake.person('ada', 1101)
    fake.group('A, "b" (c) * \\ + <d>; #1 = Ü 漢', 1201, [ada])
    expect((await directory().members(groupOf(1201))).members).toHaveLength(1)
  })

  test('more than a page of them', async () => {
    fake.group('All', 1201, Array.from({ length: 1203 }, (_, i) => fake.person(`p${i}`, 2000 + i)))
    expect((await directory().members(groupOf(1201))).members).toHaveLength(1203)
  })

  test('everybody of the company: who may sign in, and no computer', async () => {
    fake.person('ada', 1101)
    fake.person('off', 1102, { off: true })
    fake.person('PC01$', 1103, { computer: true })
    fake.group('Engineers', 1201)
    expect((await directory().members({ kind: 'group', externalId: COMPANY.externalId, name: null })).members).toMatchObject([{ address: 'ada@example.test' }])
  })

  test('a group that is not there, or that is a person, is unread and not empty', async () => {
    fake.person('ada', 1101)
    const from = directory()
    for (const externalId of [idOfSid(sid(9999)), idOfSid(sid(1101)), 'site:3', 'but:x', 'sid:*']) expect([externalId, await from.members({ kind: 'group', externalId, name: 'X' })]).toMatchObject([externalId, { members: [], problem: 'unread' }])
  })
})
