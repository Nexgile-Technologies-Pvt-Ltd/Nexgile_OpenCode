import { describe, expect, test } from 'bun:test'
import { gunzipSync } from 'node:zlib'
import { bytesOf, sameBytes, textOf } from '../bytes.ts'
import { readEnvelope, signedBytes, writeEnvelope } from '../envelope.ts'
import { digestPackage, packPackage, readPublicKey, REFUSALS, REPORT_PATH, STATEMENT_PATH, STATEMENT_TYPE, verifyRelease, type ReleaseRefusal, type VerifyOptions } from '../index.ts'
import { changed, entriesIn, rawArchive, release, REPORT, signerOf, small, testKey, TIME, trusted, zipped } from './helpers.ts'

const good = await release()
const given = new Set<string>()
async function check(archive: Uint8Array, options: Partial<VerifyOptions> = {}) {
  const result = await verifyRelease(archive, { keys: [trusted()], now: TIME, ...options })
  if (!result.ok) given.add(result.reason)
  return result
}
/** `reason: message` of a refusal, or `ok`. */
const verdict = async (archive: Uint8Array, options?: Partial<VerifyOptions>) => {
  const result = await check(archive, options)
  return result.ok ? 'ok' : `${result.reason}: ${result.message}`
}
const reason = async (archive: Uint8Array, options?: Partial<VerifyOptions>) => (await verdict(archive, options)).split(':')[0]

/** A release whose statement says something else, signed with the right key. */
async function saying(change: Record<string, unknown> | string, type = STATEMENT_TYPE): Promise<Uint8Array> {
  const signer = await signerOf()
  const old = JSON.parse(textOf(readEnvelope((await entriesIn(good)).get(STATEMENT_PATH)!)!.body)!)
  const body = bytesOf(typeof change === 'string' ? change : JSON.stringify({ ...old, ...change }))
  const statement = writeEnvelope({ type, body, signatures: [{ keyid: (await readPublicKey(signer.public_key))!.id, signature: await signer.sign(signedBytes(type, body)) }] })
  return changed(good, (entries) => entries.set(STATEMENT_PATH, statement))
}

describe('a good release', () => {
  test('gives the statement, the package, the report and who signed', async () => {
    const result = await check(good)
    if (!result.ok) throw new Error(result.message)
    expect(result.statement).toMatchObject({ name: 'letter-reader', version: '1.2.0' })
    expect(result.package.model.agents.reader!.title).toBe('Briefe lesen – für den Kundendienst ✉️')
    expect(new Map(result.package.files)).toEqual(new Map([...small()].sort()))
    expect(result.report).toEqual(REPORT)
    expect(result.signed_by).toEqual([{ key_id: (await readPublicKey(testKey().public_key))!.id, name: 'Key 0' }])
  })

  test('is good again when it was unpacked and packed: the digest does not hang on the archive', async () => {
    expect(await verdict(zipped(gunzipSync(good), { level: 1 }))).toBe('ok')
  })
})

describe('one changed bit', () => {
  /** What an archive says after the change, in one word. A release that is accepted has to be the same one. */
  async function after(tar: Uint8Array): Promise<string> {
    const result = await check(zipped(tar, { level: 0 }))
    if (!result.ok) return result.reason
    const same = [...small()].every(([path, bytes]) => sameBytes(result.package.files.get(path)!, bytes)) && result.package.files.size === 3 && result.statement.version === '1.2.0' && sameBytes(result.report!, REPORT)
    return same ? 'the same release' : 'ANOTHER RELEASE'
  }

  test('in every byte of the content, and in every third one between: each is refused, with the reason of its place', async () => {
    const tar = new Uint8Array(gunzipSync(good))
    const found: Record<string, Record<string, number>> = {}
    // Each entry is a header of 512 bytes, the content, and zeros up to the next 512
    const places: { name: string; from: number; to: number }[] = []
    let at = 0
    for (const [path, { length }] of await entriesIn(good)) {
      const name = path.startsWith('.release') ? path : 'a file'
      places.push({ name: 'a header', from: at, to: at + 512 }, { name, from: at + 512, to: at + 512 + length }, { name: 'a gap', from: at + 512 + length, to: (at += 512 + Math.ceil(length / 512) * 512) })
    }
    places.push({ name: 'the end', from: at, to: tar.length })
    for (const { name, from, to } of places) {
      for (let byte = from; byte < to; byte += name.startsWith('a ') && name !== 'a file' ? 3 : 1) {
        const copy = tar.slice()
        copy[byte]! ^= 1 << (byte % 8)
        const word = await after(copy)
        ;(found[name] ??= {})[word] = (found[name]![word] ?? 0) + 1
      }
    }
    const only = (name: string) => Object.keys(found[name]!)
    expect(only('a header')).toEqual(['not_a_release'])
    expect(only('a gap')).toEqual(['not_a_release'])
    expect(only('the end')).toEqual(['not_a_release'])
    expect(only('a file')).toEqual(['digest_differs'])
    expect(only(REPORT_PATH)).toEqual(['digest_differs'])
    const { 'the same release': same = 0, ...refused } = found[STATEMENT_PATH]!
    expect(Object.keys(refused).sort()).toEqual(['bad_signature', 'not_a_release', 'unknown_key'])
    // The word "keyid" is not signed and may be missing, so its five letters change nothing
    expect(same).toBe(5)
  }, 60_000)

  test('in each byte of the packed file', async () => {
    const words = new Set<string>()
    for (let byte = 0; byte < good.length; byte++) {
      const copy = good.slice()
      copy[byte]! ^= 1 << (byte % 8)
      const result = await check(copy)
      words.add(result.ok ? (sameBytes(gunzipSync(copy), gunzipSync(good)) ? 'the same bytes' : 'OTHER BYTES') : result.reason)
    }
    expect(words.has('OTHER BYTES')).toBe(false)
    expect(words.has('not_a_release')).toBe(true)
  }, 60_000)
})

describe('files that are not those that were signed', () => {
  test.each<[string, (entries: Map<string, Uint8Array>) => void, ReleaseRefusal]>([
    ['one more', (entries) => entries.set('policies/more.cedar', bytesOf('permit(principal, action, resource);')), 'digest_differs'],
    ['one less', (entries) => entries.delete('models.yaml'), 'digest_differs'],
    ['none at all', (entries) => [...small().keys()].forEach((path) => entries.delete(path)), 'digest_differs'],
    ['another name', (entries) => entries.set('agents/writer.yaml', entries.get('agents/reader.yaml')!).delete('agents/reader.yaml'), 'digest_differs'],
    ['another report', (entries) => entries.set(REPORT_PATH, bytesOf('{"cases":12,"passed":13}\n')), 'digest_differs'],
    ['no report', (entries) => entries.delete(REPORT_PATH), 'test_report_missing'],
    ['a file that a package does not have', (entries) => entries.set('run.sh', bytesOf('echo')), 'not_a_release'],
    ['a path out of the folder', (entries) => entries.set('agents/../../x', bytesOf('x')), 'not_a_release'],
    ['no statement', (entries) => entries.delete(STATEMENT_PATH), 'not_a_release'],
  ])('%s', async (_, change, expected) => {
    expect(await reason(await changed(good, change))).toBe(expected)
  })

  test('the file is named when it is about one, and the statement when it was signed', async () => {
    expect(await check(await changed(good, (entries) => entries.set('agents/../../x', bytesOf('x'))))).toMatchObject({ ok: false, file: 'agents/../../x', message: 'A path never leaves the folder of the package: ".." is not possible.' })
    expect(await check(await changed(good, (entries) => entries.set(REPORT_PATH, bytesOf('{}'))))).toMatchObject({ ok: false, file: REPORT_PATH, statement: { name: 'letter-reader' } })
    const unknown = await check(good, { keys: [trusted(1)] })
    expect(unknown).toMatchObject({ ok: false, reason: 'unknown_key' })
    expect('statement' in unknown).toBe(false)
  })

  test('the files of another release under this statement', async () => {
    const other = await release({ files: small().set('models.yaml', bytesOf('models:\n  main: {}\n  judge: {}\n')) })
    const files = await entriesIn(other)
    expect(await reason(await changed(good, (entries) => files.forEach((bytes, path) => path !== STATEMENT_PATH && entries.set(path, bytes))))).toBe('digest_differs')
  })
})

describe('the test report', () => {
  test('is needed, except where the caller says that it is not', async () => {
    const without = await release({ report: undefined })
    expect(await verdict(without)).toBe('test_report_missing: This release has no test report. Without one it can be installed only in an area that is marked as test.')
    expect(await verdict(without, { test_report: 'optional' })).toBe('ok')
  })

  test('that was taken out or added is refused also where none is needed', async () => {
    expect(await verdict(await changed(good, (entries) => entries.delete(REPORT_PATH)), { test_report: 'optional' })).toBe('test_report_missing: The test report that belongs to this release is missing in the file.')
    expect(await reason(await changed(await release({ report: undefined }), (entries) => entries.set(REPORT_PATH, REPORT)), { test_report: 'optional' })).toBe('digest_differs')
  })
})

describe('keys', () => {
  test('nobody trusted, another one trusted', async () => {
    expect(await reason(good, { keys: [] })).toBe('unknown_key')
    expect(await verdict(good, { keys: [trusted(1), trusted(2)] })).toMatch(/^unknown_key: The key [0-9a-f]{16} of this release is not trusted here\./)
  })

  test('a revoked one, also when the same key is there a second time as active', async () => {
    const revoked = trusted(0, { name: 'Old', state: 'revoked' })
    expect(await verdict(good, { keys: [revoked] })).toBe('key_revoked: The key "Old" was revoked, so nothing that it has signed is trusted. Sign the release again with another key.')
    for (const keys of [[revoked, trusted()], [trusted(), revoked]]) expect(await reason(good, { keys })).toBe('key_revoked')
  })

  test('one that ended between signing and installing, to the second', async () => {
    // Signed while the key was valid. The signer could have written any time, so it does not count
    const until = (valid_until: string, now: string) => verdict(good, { keys: [trusted(0, { valid_until })], now: new Date(now) })
    expect(await until('2027-01-01T00:00:00Z', '2026-12-31T23:59:59Z')).toBe('ok')
    expect(await until('2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')).toBe('key_expired: The key "Key 0" was valid until 2027-01-01. Sign the release again with a new key.')
    // The same moment in another zone
    expect(await until('2027-01-01T05:30:00+05:30', '2026-12-31T23:59:59Z')).toBe('ok')
    expect(await until('2027-01-01T05:30:00+05:30', '2027-01-01T00:00:00Z')).toStartWith('key_expired')
    const from = (now: string) => verdict(good, { keys: [trusted(0, { valid_from: '2027-01-01T00:00:00Z' })], now: new Date(now) })
    expect(await from('2026-12-31T23:59:59Z')).toBe('key_expired: The key "Key 0" is valid from 2027-01-01 on, and not yet.')
    expect(await from('2027-01-01T00:00:00Z')).toBe('ok')
    const later = trusted(0, { valid_from: '2027-01-01T00:00:00Z', valid_until: '2028-01-01T00:00:00Z' })
    expect(await verdict(good, { keys: [later], now: new Date('2026-12-31T23:59:59Z') })).toBe('key_expired: The key "Key 0" is valid from 2027-01-01 on, and not yet.')
    expect(await verdict(good, { keys: [later], now: new Date('2028-01-01T00:00:00Z') })).toStartWith('key_expired: The key "Key 0" was valid until 2028-01-01.')
  })

  test('without a time, the dates are compared with now', async () => {
    const at = (offset: number) => new Date(Date.now() + offset).toISOString()
    expect(await verifyRelease(good, { keys: [trusted(0, { valid_until: at(60_000) })] })).toMatchObject({ ok: true })
    expect(await verifyRelease(good, { keys: [trusted(0, { valid_until: at(-60_000) })] })).toMatchObject({ ok: false, reason: 'key_expired' })
  })

  test('two signatures, of which one is good', async () => {
    const both = await release({ signers: [await signerOf(1), await signerOf(2)] })
    const names = async (options: Partial<VerifyOptions>) => {
      const result = await check(both, options)
      return result.ok ? result.signed_by.map(({ name }) => name) : result.reason
    }
    expect(await names({ keys: [trusted(1), trusted(2)] })).toEqual(['Key 1', 'Key 2'])
    expect(await names({ keys: [trusted(2)] })).toEqual(['Key 2'])
    expect(await names({ keys: [trusted(1, { state: 'revoked' }), trusted(2)] })).toEqual(['Key 2'])
    expect(await names({ keys: [trusted(1, { state: 'revoked' }), trusted(3)] })).toBe('key_revoked')
    expect(await names({ keys: [trusted(1, { valid_until: '2020-01-01T00:00:00Z' }), trusted(2, { state: 'revoked' })] })).toBe('key_revoked')
    // One that does not fit any more, beside a good one
    const damaged = await changed(both, (entries) => {
      const envelope = readEnvelope(entries.get(STATEMENT_PATH)!)!
      envelope.signatures[0]!.signature[5]! ^= 1
      entries.set(STATEMENT_PATH, writeEnvelope(envelope))
    })
    expect(await reason(damaged, { keys: [trusted(1), trusted(2)] })).toBe('ok')
    expect(await reason(damaged, { keys: [trusted(1)] })).toBe('bad_signature')
  })

  test('a signature without an id is tried with every key, and an id of another key does not help', async () => {
    const withId = async (keyid: string) =>
      changed(good, (entries) => {
        const envelope = readEnvelope(entries.get(STATEMENT_PATH)!)!
        envelope.signatures[0]!.keyid = keyid
        entries.set(STATEMENT_PATH, writeEnvelope(envelope))
      })
    expect(await reason(await withId(''), { keys: [trusted(1), trusted()] })).toBe('ok')
    expect(await verdict(await withId(''), { keys: [trusted(1)] })).toStartWith('unknown_key: The key of this release is not trusted here.')
    expect(await reason(await withId((await readPublicKey(testKey(1).public_key))!.id), { keys: [trusted(1), trusted()] })).toBe('bad_signature')
  })

  test('no signature, and too many of them', async () => {
    const withSignatures = (count: number) =>
      changed(good, (entries) => {
        const envelope = readEnvelope(entries.get(STATEMENT_PATH)!)!
        entries.set(STATEMENT_PATH, writeEnvelope({ ...envelope, signatures: Array.from({ length: count }, () => envelope.signatures[0]!) }))
      })
    expect(await verdict(await withSignatures(0))).toBe('not_a_release: Nobody has signed this release.')
    expect(await verdict(await withSignatures(10))).toBe('ok')
    expect(await verdict(await withSignatures(11))).toBe('not_a_release: A release has at most 10 signatures. This one has 11.')
  })

  test('a list with a mistake is one of the settings: it throws and names the key', async () => {
    const wrong = async (more: object) => {
      try {
        await check(good, { keys: [trusted(1), trusted(0, more)] })
        return 'nothing'
      } catch (error) {
        expect(error).toBeInstanceOf(TypeError)
        return (error as Error).message
      }
    }
    expect(await wrong({ public_key: 'hello' })).toBe('The trusted key 2 ("Key 0") cannot be used: its public key is no Ed25519 key.')
    expect(await wrong({ valid_until: 'soon' })).toBe('The trusted key 2 ("Key 0") cannot be used: valid_until: Write a day and a time with its zone, such as "2027-01-31T00:00:00Z".')
    expect(await wrong({ valid_until: '2027-01-31T00:00:00' })).toContain('with its zone')
    expect(await wrong({ state: 'on' })).toContain('state')
    expect(await wrong({ valid_untill: '2020-01-01T00:00:00Z' })).toContain('valid_untill')
    expect(await wrong({ name: undefined })).toStartWith('The trusted key 2 cannot be used: name: ')
    await expect(check(good, { now: new Date('soon') })).rejects.toThrow('"now" is no time.')
  })
})

describe('the statement of a trusted signer', () => {
  test('of a newer format, whatever else is in it', async () => {
    expect(await verdict(await saying({ format: 'nexgile.agents/v2' }))).toBe('format_too_new: This release has the format "nexgile.agents/v2", and this program knows "nexgile.agents/v1". Use a newer version of this program.')
    const later = await changed(await saying({ format: 'nexgile.agents/v10', agents: 3 }), (entries) => entries.set('plans/a.yaml', bytesOf('new: true')))
    expect(await reason(later)).toBe('format_too_new')
  })

  test('with a field that this program does not know is not passed over', async () => {
    expect(await verdict(await saying({ only_until: '2027' }))).toBe('format_too_new: The statement of this release has the field "only_until", which this program does not know. Use a newer version of this program.')
  })

  test.each<[string, Record<string, unknown> | string]>([
    ['without a digest', { digest: undefined }],
    ['with a digest in capital letters', { digest: 'A'.repeat(64) }],
    ['of another format', { format: 'nexgile.agents/v0' }],
    ['with a time that is none', { time: 'today' }],
    ['that is a list', '[]'],
    ['that is empty', ''],
    ['that is no JSON', '{"name":'],
  ])('%s', async (_, change) => {
    expect(['not_a_release', 'package_invalid']).toContain((await reason(await saying(change)))!)
  })

  test('of another kind of file', async () => {
    expect(await verdict(await saying({}, 'application/vnd.in-toto+json'))).toBe('not_a_release: This is a signed file of the kind "application/vnd.in-toto+json", and no release of an agent package.')
  })

  test('about another name or version than the package in it', async () => {
    expect(await verdict(await saying({ version: '1.3.0' }))).toBe('package_invalid: The statement says "letter-reader" 1.3.0, but the package in it is "letter-reader" 1.2.0.')
    expect(await reason(await saying({ name: 'other' }))).toBe('package_invalid')
  })

  test('about files that are not valid', async () => {
    const files = small().set('models.yaml', bytesOf('models: 1\n'))
    const digest = await digestPackage(files)
    const archive = await changed(await saying({ digest: digest.ok && digest.digest }), (entries) => entries.set('models.yaml', files.get('models.yaml')!))
    expect(await check(archive)).toMatchObject({ ok: false, reason: 'package_invalid', problems: [{ file: 'models.yaml', line: 1 }], statement: { name: 'letter-reader' } })
  })

  test('about files with a field that came later than this program: whoever signed them had checked them', async () => {
    const [[path, agent]] = [...small()].filter(([name]) => name.startsWith('agents/')) as [[string, Uint8Array]]
    const files = small().set(path, bytesOf(`${new TextDecoder().decode(agent)}\nsecond_sight: true\n`))
    const digest = await digestPackage(files)
    const archive = await changed(await saying({ digest: digest.ok && digest.digest }), (entries) => entries.set(path, files.get(path)!))
    expect(await check(archive)).toMatchObject({ ok: false, reason: 'format_too_new', message: `${path} in this release has the field "second_sight", which this program does not know. Use a newer version of this program.`, problems: [{ file: path, code: 'unknown_field' }], statement: { name: 'letter-reader' } })
  })
})

describe('no release', () => {
  test('a package that nobody has signed says so', async () => {
    const packed = packPackage(small())
    expect(await verdict(packed.ok ? packed.archive : new Uint8Array(0))).toBe('not_a_release: Nobody has signed this package: ".release/statement.dsse.json" is missing in it.')
  })

  test('empty, cut off, or something else', async () => {
    for (const bytes of [new Uint8Array(0), bytesOf('hello'), good.subarray(0, 300), good.subarray(0, good.length - 1), zipped(new Uint8Array(1_024)), rawArchive([{ path: STATEMENT_PATH, content: '{}' }]), rawArchive([{ path: STATEMENT_PATH, content: '['.repeat(60_000) }])]) expect(await reason(bytes)).toBe('not_a_release')
  })

  test('the rest is not unpacked before a trusted key has signed', async () => {
    // Behind the statement comes something that would be refused with another reason
    const archive = await changed(good, (entries) => entries.set('agents/../../x', bytesOf('x')))
    expect(await reason(archive)).toBe('not_a_release')
    expect(await reason(archive, { keys: [trusted(1)] })).toBe('unknown_key')
  })

  test('every reason was given by one of the tests above', () => {
    expect([...given].sort()).toEqual([...REFUSALS].sort())
  })
})
