import { describe, expect, test } from 'bun:test'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { PackageMemory, readPackage } from '../../files/index.ts'
import { bytesOf, fromBase64, join, textOf, toBase64 } from '../bytes.ts'
import { readEnvelope, signedBytes, writeEnvelope } from '../envelope.ts'
import { bytesToSign, digestPackage, generateKeys, keySigner, prepareRelease, readPublicKey, signRelease, STATEMENT_PATH, STATEMENT_TYPE, unpackPackage, verifyRelease, withSignature, packPackage, type Signer } from '../index.ts'
import { hex, release, REPORT, signerOf, small, testKey, TIME, trusted } from './helpers.ts'

const input = { files: small(), report: REPORT, released_by: 'person:mia@acme.test', time: TIME }

test('who has read the files gives the memory, and they are not read once more', async () => {
  const memory = new PackageMemory()
  const read = readPackage(input.files, memory)
  if (!read.ok) throw new Error(read.problems[0]!.message)
  const manifest = read.package.model.manifest
  const signed = await prepareRelease({ ...input, memory })
  expect(signed).toEqual(await prepareRelease(input))
  // it shows in the statement what the memory says
  memory.right.set(input.files.get('agent-package.yaml')!, { path: 'agent-package.yaml', value: { ...manifest, version: '9.9.9' } })
  expect(await prepareRelease({ ...input, memory })).toMatchObject({ ok: true, statement: { version: '9.9.9', digest: signed.ok ? signed.statement.digest : '' } })
})

describe('DSSE', () => {
  test('the test vector of the specification: its bytes, its envelope and its signature', async () => {
    const body = bytesOf('hello world')
    const type = 'http://example.com/HelloWorld'
    expect(textOf(signedBytes(type, body))).toBe('DSSEv1 29 http://example.com/HelloWorld 11 hello world')

    const text = '{"payload": "aGVsbG8gd29ybGQ=",\n "payloadType": "http://example.com/HelloWorld",\n "signatures": [{"sig": "A3JqsQGtVsJ2O2xqrI5IcnXip5GToJ3F+FnZ+O88SjtR6rDAajabZKciJTfUiHqJPcIAriEGAHTVeCUjW2JIZA=="}]}'
    const envelope = readEnvelope(bytesOf(text))!
    expect(envelope).toMatchObject({ type, body, signatures: [{ keyid: '' }] })
    // The key of the specification is one of ECDSA P-256. A release has Ed25519, so it is used here only to check the bytes
    const coordinate = (value: bigint) => Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
    const point = join([new Uint8Array([4]), coordinate(46950820868899156662930047687818585632848591499744589407958293238635476079160n), coordinate(5640078356564379163099075877009565129882514886557779369047442380624545832820n)])
    const key = await crypto.subtle.importKey('raw', point, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, new Uint8Array(envelope.signatures[0]!.signature), new Uint8Array(signedBytes(type, body)))).toBe(true)
  })

  test('the lengths are those of the bytes, not of the characters', () => {
    expect(textOf(signedBytes('ü', bytesOf('€')))).toBe('DSSEv1 2 ü 3 €')
  })

  test('an envelope comes back, and fields that nobody knows are left alone', () => {
    const envelope = { type: 'a/b', body: bytesOf('{}'), signatures: [{ keyid: 'k', signature: new Uint8Array(64).fill(3) }] }
    expect(readEnvelope(writeEnvelope(envelope))).toEqual(envelope)
    const more = JSON.parse(textOf(writeEnvelope(envelope))!)
    expect(readEnvelope(bytesOf(JSON.stringify({ ...more, later: 1, signatures: [{ ...more.signatures[0], cert: 'x' }] })))).toEqual(envelope)
  })

  test.each(['', '{', 'null', '[]', '{}', '{"payload":"e30=","payloadType":"a"}', '{"payload":1,"payloadType":"a","signatures":[]}', '{"payload":"e30","payloadType":"a","signatures":[{}]}', '{"payload":"e31=","payloadType":"a","signatures":[]}', '{"payload":"e 30=","payloadType":"a","signatures":[]}'])('%j is no envelope', (text) => {
    expect(readEnvelope(bytesOf(text))).toBeNull()
  })

  test('base64 has one form for the same bytes, in each of the two alphabets', () => {
    for (let length = 0; length < 70; length++) {
      const bytes = Uint8Array.from({ length }, (_, at) => (at * 251 + length) % 256)
      const text = Buffer.from(bytes).toString('base64')
      expect(toBase64(bytes)).toBe(text)
      for (const form of [text, text.replace(/=+$/, ''), Buffer.from(bytes).toString('base64url')]) expect(fromBase64(form)).toEqual(bytes)
    }
    // One bit more in the last character, too much or too little filling, other characters
    for (const text of ['e31=', 'e30==', 'e', 'e30=e30=', '=', 'e3 0', 'e30=\n', 'e3ü0']) expect(fromBase64(text)).toBeNull()
  })
})

describe('keys', () => {
  test('a new pair is one that other programs read', async () => {
    const { public_key, private_key } = await generateKeys()
    const signer = await keySigner(private_key)
    if (!signer.ok) throw new Error(signer.message)
    expect(signer.signer.public_key).toBe(public_key)
    const signature = await signer.signer.sign(bytesOf('hello'))
    expect(verify(null, Buffer.from('hello'), createPublicKey(public_key), signature)).toBe(true)
    expect((await generateKeys()).private_key).not.toBe(private_key)
  })

  test('the id of a key is the hash of its file, so that openssl finds the same one', async () => {
    const { public_key } = testKey()
    const key = await readPublicKey(public_key)
    expect(key!.id).toBe(await hex(new Uint8Array(createPublicKey(public_key).export({ format: 'der', type: 'spki' }))))
    // Without the two lines, and with the line ends of Windows
    const line = public_key.split('\n')[1]!
    for (const text of [line, public_key.replaceAll('\n', '\r\n'), `\n${public_key}\n\n`]) expect(await readPublicKey(text)).toEqual(key)
  })

  test('what is no public key', async () => {
    const line = testKey().public_key.split('\n')[1]!
    for (const text of ['', 'hello', testKey().private_key, line.slice(4), `AAAA${line.slice(4)}`, `${line}AAAA`]) expect(await readPublicKey(text)).toBeNull()
  })

  test('what is no private key gets a sentence, and the sentence does not hold the key', async () => {
    const { private_key, public_key } = testKey()
    for (const text of ['', 'hello', public_key, private_key.slice(0, 60), generateKeyPairSync('x25519').privateKey.export({ format: 'pem', type: 'pkcs8' }) as string]) expect(await keySigner(text)).toEqual({ ok: false, message: 'This is no private Ed25519 key. Its file begins with "-----BEGIN PRIVATE KEY-----".' }) // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(await keySigner('-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIG=\n-----END ENCRYPTED PRIVATE KEY-----')).toMatchObject({ ok: false, message: expect.stringContaining('protected by a password') })
  })
})

describe('a release', () => {
  test('has the same bytes everywhere, also its signature: it is compared with a stored value', async () => {
    expect(await hex(await release())).toBe('44a620a3adaad96aa7277bd3ff27959d52ed51f22b2bfc6c63cecebf7ec4bde0')
  })

  test('says what is in the package', async () => {
    const signed = await signRelease({ ...input, signers: [await signerOf()] })
    const digest = await digestPackage(small())
    expect(signed).toMatchObject({
      ok: true,
      statement: { name: 'letter-reader', version: '1.2.0', digest: digest.ok && digest.digest, format: 'nexgile.agents/v1', time: '2026-12-25T10:00:00.000Z', test_report: { digest: await hex(REPORT) }, released_by: 'person:mia@acme.test' },
    })
    const unpacked = unpackPackage(signed.ok ? signed.archive : new Uint8Array(0))
    const envelope = JSON.parse(textOf((unpacked.ok && unpacked.release?.statement) || new Uint8Array(0))!)
    expect(envelope).toMatchObject({ payloadType: STATEMENT_TYPE, signatures: [{ keyid: (await readPublicKey(testKey().public_key))!.id }] })
    // Node.js checks the signature with its own library
    const body = Buffer.from(envelope.payload, 'base64')
    expect(verify(null, Buffer.concat([Buffer.from(`DSSEv1 42 application/vnd.nexgile.agent-release+json ${body.length} `), body]), createPublicKey(testKey().public_key), Buffer.from(envelope.signatures[0].sig, 'base64'))).toBe(true)
  })

  test('takes the time of now, and has no report when there is none', async () => {
    const before = Date.now()
    const signed = await signRelease({ files: small(), released_by: 'person:mia@acme.test', signers: [await signerOf()] })
    if (!signed.ok) throw new Error(JSON.stringify(signed.problems))
    expect(signed.statement.test_report).toBeNull()
    expect(Date.parse(signed.statement.time)).toBeGreaterThanOrEqual(before)
    expect(Date.parse(signed.statement.time)).toBeLessThanOrEqual(Date.now())
  })

  test('with a key that never leaves its service: the signature comes later', async () => {
    const prepared = await prepareRelease(input)
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.problems))
    const service: Signer = await signerOf(5)
    // the statement was stored meanwhile, and what has to be signed follows from it
    expect(bytesToSign(prepared.envelope)).toEqual(prepared.to_sign)
    expect(bytesToSign(bytesOf('{}'))).toBeNull()
    const signed = await withSignature(prepared.envelope, { public_key: service.public_key, signature: await service.sign(prepared.to_sign) })
    if (!signed.ok) throw new Error(signed.message)
    const packed = packPackage(input.files, { statement: signed.envelope, report: REPORT })
    expect(await verifyRelease(packed.ok ? packed.archive : new Uint8Array(0), { keys: [trusted(5)] })).toMatchObject({ ok: true, statement: prepared.statement, signed_by: [{ name: 'Key 5' }] })
  })

  test('a signature for other bytes is found when it is put in, not at the customer', async () => {
    const prepared = await prepareRelease(input)
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.problems))
    const service = await signerOf(5)
    const other = async (bytes: Uint8Array, public_key = service.public_key) => withSignature(prepared.envelope, { public_key, signature: await service.sign(bytes) })
    for (const result of [await other(prepared.envelope), await other(prepared.to_sign, testKey(6).public_key)]) expect(result).toMatchObject({ ok: false, message: expect.stringContaining('does not fit') })
    expect(await other(prepared.to_sign, 'hello')).toMatchObject({ ok: false, message: expect.stringContaining('no public Ed25519 key') })
    expect(await withSignature(bytesOf('{}'), { public_key: service.public_key, signature: new Uint8Array(64) })).toEqual({ ok: false, message: 'This is no statement of a release.' })
    const broken: Signer = { public_key: service.public_key, sign: () => new Uint8Array(64) }
    expect(await signRelease({ ...input, signers: [broken] })).toMatchObject({ ok: false, problems: [{ message: expect.stringContaining('does not fit') }] })
  })

  test('signed twice with one key has one signature, and at most ten keys sign', async () => {
    const signers = await Promise.all(Array.from({ length: 11 }, (_, at) => signerOf(at)))
    const envelopeOf = async (archive: Uint8Array) => {
      const unpacked = unpackPackage(archive)
      return readEnvelope((unpacked.ok && unpacked.release?.statement) || new Uint8Array(0))!
    }
    expect((await envelopeOf(await release({ signers: [signers[0]!, signers[1]!, signers[0]!] }))).signatures).toHaveLength(2)
    expect((await envelopeOf(await release({ signers: signers.slice(0, 10) }))).signatures).toHaveLength(10)
    expect(await signRelease({ ...input, signers })).toMatchObject({ ok: false, problems: [{ message: 'A release has at most 10 signatures.' }] })
  })

  test('is not made without a key, from a package with a mistake, or without a person', async () => {
    const signers = [await signerOf()]
    expect(await signRelease({ ...input, signers: [] })).toMatchObject({ ok: false, problems: [{ message: 'Nobody signs this release. Give at least one key.' }] })
    expect(await signRelease({ ...input, files: small().set('models.yaml', bytesOf('models: 1\n')), signers })).toMatchObject({ ok: false, problems: [{ file: 'models.yaml', line: 1 }] })
    expect(await signRelease({ ...input, released_by: 'Mia', signers })).toMatchObject({ ok: false, problems: [{ path: ['released_by'] }] })
    expect(await signRelease({ ...input, report: new Uint8Array(10 * 1024 * 1024 + 1), signers })).toMatchObject({ ok: false, problems: [{ file: '.release/test-report.json' }] })
  })

  test('the error of a key service comes through as it is', async () => {
    const away: Signer = { public_key: testKey().public_key, sign: () => Promise.reject(new Error('The key service does not answer.')) }
    await expect(signRelease({ ...input, signers: [away] })).rejects.toThrow('The key service does not answer.')
  })
})

test('the file with the statement is where the page says', () => expect(STATEMENT_PATH).toBe('.release/statement.dsse.json'))
