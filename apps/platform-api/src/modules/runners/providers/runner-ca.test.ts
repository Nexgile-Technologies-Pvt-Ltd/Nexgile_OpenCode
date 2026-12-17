/**
 * OPS-11 M2: the runner CA's certificates, checked by two independent parsers (node:crypto's X509Certificate and
 * `openssl verify`/`openssl x509`), and the DER builder under them. Every refusal the issuer promises is exercised.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { createPrivateKey, generateKeyPairSync, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bitString, boolean, children, DerError, encodeLength, integer, namedBits, oid, pemBlocks, readOid, readTlv, sequence, setOf, time } from './der.ts'
import { BACKDATE_MS, createRunnerCa, issueLeaf, KEY_USAGE, loadRunnerCa, MAX_VALID_HOURS, MIN_LEAF_HOURS, parseCertificate, RunnerCaIssuer } from './runner-ca.ts'
import { RunnerHostError } from './runner-host.ts'

const dir = mkdtempSync(join(tmpdir(), 'runner-ca-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
let fileNo = 0
const file = (text: string) => {
  const path = join(dir, `f${++fileNo}.pem`)
  writeFileSync(path, text)
  return path
}
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const DNS = 'nexgile-runner-0a1b2c3d-1111-4222-8333-944455556666.nexgile-runners.nexgile-runners.svc.cluster.local'
const call = { signal: new AbortController().signal }
const HAS_OPENSSL = Bun.which('openssl') !== null

function openssl(args: string[]): { code: number; out: string } {
  const r = Bun.spawnSync(['openssl', ...args], { stdout: 'pipe', stderr: 'pipe' })
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}` }
}

/** Throws unless `fn` throws `RunnerHostError('invalid')` or `Error` with `text` in its message. */
function refuses(fn: () => unknown, text: string | RegExp) {
  let caught: unknown
  try {
    fn()
  } catch (err) {
    caught = err
  }
  expect(caught).toBeInstanceOf(Error)
  expect((caught as Error).message).toMatch(text)
  return caught as Error
}

describe('der', () => {
  test('lengths are minimal: short form below 128, long form with the fewest octets above', () => {
    expect(hex(encodeLength(0))).toBe('00')
    expect(hex(encodeLength(127))).toBe('7f')
    expect(hex(encodeLength(128))).toBe('8180')
    expect(hex(encodeLength(255))).toBe('81ff')
    expect(hex(encodeLength(256))).toBe('820100')
    expect(hex(encodeLength(65536))).toBe('83010000')
    expect(() => encodeLength(-1)).toThrow(DerError)
  })

  test('INTEGERs are minimal two’s complement with a leading zero when the top bit is set', () => {
    expect(hex(integer(0))).toBe('020100')
    expect(hex(integer(2))).toBe('020102')
    expect(hex(integer(127))).toBe('02017f')
    expect(hex(integer(128))).toBe('02020080')
    expect(hex(integer(256))).toBe('02020100')
    expect(hex(integer(Uint8Array.of(0, 0, 0x7f)))).toBe('02017f')
    expect(hex(integer(Uint8Array.of(0xff, 1)))).toBe('020300ff01')
    expect(hex(integer(2n ** 64n))).toBe('0209010000000000000000')
    expect(() => integer(-1)).toThrow(DerError)
  })

  test('object identifiers encode base 128 and read back', () => {
    expect(hex(oid('1.2.840.113549'))).toBe('06062a864886f70d')
    expect(hex(oid('2.5.29.19'))).toBe('0603551d13')
    expect(hex(oid('1.2.840.10045.4.3.2'))).toBe('06082a8648ce3d040302')
    for (const id of ['1.3.6.1.5.5.7.3.1', '2.5.4.3', '2.999.3', '1.2.840.113549.1.1.11']) expect(readOid(readTlv(oid(id)))).toBe(id)
    expect(() => oid('1.40')).toThrow(DerError)
    expect(() => oid('3.1')).toThrow(DerError)
    expect(() => oid('1.02')).toThrow(DerError)
  })

  test('times are UTCTime through 2049 and GeneralizedTime from 2050, whole seconds in UTC', () => {
    expect(new TextDecoder().decode(readTlv(time(new Date('2026-12-10T08:09:10.999Z'))).content)).toBe('261210080910Z')
    expect(readTlv(time(new Date('2049-12-31T23:59:59Z'))).tag).toBe(0x17)
    const late = readTlv(time(new Date('2050-01-01T00:00:00Z')))
    expect(late.tag).toBe(0x18)
    expect(new TextDecoder().decode(late.content)).toBe('20500101000000Z')
    expect(() => time(new Date('1949-12-31T00:00:00Z'))).toThrow(DerError)
    expect(() => time(new Date(Number.NaN))).toThrow(DerError)
  })

  test('named bits drop trailing zero bits (KeyUsage), booleans are 0xFF, SET OF is sorted', () => {
    expect(hex(namedBits([KEY_USAGE.digitalSignature]))).toBe('03020780')
    expect(hex(namedBits([KEY_USAGE.keyCertSign, KEY_USAGE.cRLSign]))).toBe('03020106')
    expect(hex(namedBits([0, 8]))).toBe('0303078080')
    expect(hex(boolean(true))).toBe('0101ff')
    expect(hex(setOf(Uint8Array.of(2, 1, 9), Uint8Array.of(2, 1, 1)))).toBe('3106020101020109')
    expect(() => bitString(Uint8Array.of(1), 1)).toThrow(DerError)
  })

  test('the reader refuses indefinite and non-minimal lengths and content past its parent', () => {
    expect(() => readTlv(Uint8Array.of(0x30, 0x80, 0, 0))).toThrow(/indefinite/)
    expect(() => readTlv(Uint8Array.of(0x04, 0x81, 0x05, 1, 2, 3, 4, 5))).toThrow(/non-minimal/)
    expect(() => readTlv(Uint8Array.of(0x04, 0x82, 0x00, 0x90, ...new Uint8Array(0x90)))).toThrow(/non-minimal/)
    expect(() => readTlv(Uint8Array.of(0x04, 0x05, 1, 2))).toThrow(/past its parent/)
    expect(() => readTlv(Uint8Array.of(0x1f, 0x01, 0))).toThrow(/high tag/)
    const nested = sequence(integer(1), sequence(integer(2)))
    expect(children(readTlv(nested)).map((c) => c.tag)).toEqual([0x02, 0x30])
  })
})

describe('issued certificates', () => {
  const root = createRunnerCa({ commonName: 'Nexgile runners test CA' })
  const ca = loadRunnerCa(root.certPem, root.keyPem)
  const now = Date.now()
  const leaf = issueLeaf(ca, { dnsName: DNS, validHours: 720 }, now)
  const x509 = new X509Certificate(leaf.certPem)
  const caX509 = new X509Certificate(root.certPem)

  test('parse, verify against the CA key, and name the sandbox (and nothing else)', () => {
    expect(x509.verify(caX509.publicKey)).toBe(true)
    expect(x509.checkIssued(caX509)).toBe(true)
    expect(x509.checkHost(DNS)).toBe(DNS)
    expect(x509.checkHost('other.nexgile-runners.nexgile-runners.svc.cluster.local')).toBeUndefined()
    expect(x509.checkHost('nexgile-runners.svc.cluster.local')).toBeUndefined()
    expect(x509.subjectAltName).toBe(`DNS:${DNS}`)
    expect(x509.subject).toBe(`CN=${DNS.split('.')[0]}`)
    expect(x509.issuer).toBe(caX509.subject)
  })

  test('are not a CA, may only sign (digitalSignature) and serve TLS (serverAuth)', () => {
    expect(x509.ca).toBe(false)
    expect(x509.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1'])
    const parsed = parseCertificate(new Uint8Array(x509.raw))
    expect(parsed.basicConstraints).toEqual({ ca: false, pathLen: null, critical: true })
    expect(parsed.keyUsage).toEqual({ bits: [KEY_USAGE.digitalSignature], critical: true })
    expect(parsed.extendedKeyUsage).toEqual(['1.3.6.1.5.5.7.3.1'])
    expect(parsed.dnsNames).toEqual([DNS])
    expect(parsed.subjectKeyId?.length).toBe(20)
  })

  test('are valid for validHours from a few minutes back, within whole seconds', () => {
    const from = new Date(x509.validFrom).getTime()
    const to = new Date(x509.validTo).getTime()
    expect(from).toBeLessThanOrEqual(now - BACKDATE_MS)
    expect(from).toBeGreaterThan(now - BACKDATE_MS - 2000)
    expect(to).toBeLessThanOrEqual(now + 720 * 3_600_000)
    expect(to).toBeGreaterThan(now + 720 * 3_600_000 - 2000)
  })

  test('carry a fresh P-256 key, the matching private key and the CA bundle', () => {
    expect(x509.publicKey.asymmetricKeyType).toBe('ec')
    expect(x509.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1')
    expect(x509.checkPrivateKey(createPrivateKey(leaf.keyPem))).toBe(true)
    expect(leaf.keyPem).toContain('-----BEGIN PRIVATE KEY-----')
    expect(leaf.caPem).toBe(ca.bundlePem)
    expect(pemBlocks(leaf.certPem, 'CERTIFICATE')).toHaveLength(1)
    const other = issueLeaf(ca, { dnsName: DNS, validHours: 720 }, now)
    expect(other.keyPem).not.toBe(leaf.keyPem)
  })

  test('have random positive 16-octet serials', () => {
    const serials = new Set<string>()
    for (let i = 0; i < 64; i++) {
      const s = new X509Certificate(issueLeaf(ca, { dnsName: DNS, validHours: 1 }, now).certPem).serialNumber
      expect(s).toMatch(/^[4-7][0-9A-F]{31}$/)
      serials.add(s)
    }
    expect(serials.size).toBe(64)
  })

  test.skipIf(!HAS_OPENSSL)('pass openssl verify as a TLS server certificate for the name, and fail for another name or CA', () => {
    const caFile = file(root.certPem)
    const leafFile = file(leaf.certPem)
    const ok = openssl(['verify', '-CAfile', caFile, '-purpose', 'sslserver', '-verify_hostname', DNS, '-x509_strict', leafFile])
    expect(ok.out).toContain(': OK')
    expect(ok.code).toBe(0)
    const wrongName = openssl(['verify', '-CAfile', caFile, '-purpose', 'sslserver', '-verify_hostname', 'other.example.internal', leafFile])
    expect(wrongName.code).not.toBe(0)
    const stranger = createRunnerCa({ commonName: 'Someone else' })
    const wrongCa = openssl(['verify', '-CAfile', file(stranger.certPem), leafFile])
    expect(wrongCa.code).not.toBe(0)
    const asClient = openssl(['verify', '-CAfile', caFile, '-purpose', 'sslclient', leafFile])
    expect(asClient.code).not.toBe(0)
  })

  test.skipIf(!HAS_OPENSSL)('read in openssl x509 as CA:FALSE, digitalSignature, serverAuth, with the SAN and key ids', () => {
    // Windows' openssl ends its lines with CRLF
    const text = openssl(['x509', '-in', file(leaf.certPem), '-noout', '-text']).out.replace(/\r\n/g, '\n')
    expect(text).toContain('Version: 3 (0x2)')
    expect(text).toContain('Signature Algorithm: ecdsa-with-SHA256')
    expect(text).toMatch(/X509v3 Basic Constraints: critical\s+CA:FALSE/)
    expect(text).toMatch(/X509v3 Key Usage: critical\s+Digital Signature\n/)
    expect(text).toMatch(/X509v3 Extended Key Usage:\s+TLS Web Server Authentication\n/)
    expect(text).toContain(`DNS:${DNS}`)
    expect(text).toContain('X509v3 Subject Key Identifier')
    expect(text).toContain('X509v3 Authority Key Identifier')
    expect(text).toContain('NIST CURVE: P-256')
    // The CA's own certificate too: CA:TRUE, keyCertSign and cRLSign.
    const caText = openssl(['x509', '-in', file(root.certPem), '-noout', '-text']).out
    expect(caText).toMatch(/X509v3 Basic Constraints: critical\s+CA:TRUE/)
    expect(caText).toMatch(/X509v3 Key Usage: critical\s+Certificate Sign, CRL Sign/)
  })

  test.skipIf(!HAS_OPENSSL)('come from P-384 and RSA CAs too', () => {
    for (const keyType of ['ec-p384', 'rsa-2048'] as const) {
      const other = createRunnerCa({ commonName: `CA ${keyType}`, keyType })
      const issued = issueLeaf(loadRunnerCa(other.certPem, other.keyPem), { dnsName: DNS, validHours: 24 }, Date.now())
      expect(new X509Certificate(issued.certPem).verify(new X509Certificate(other.certPem).publicKey)).toBe(true)
      const r = openssl(['verify', '-CAfile', file(other.certPem), '-purpose', 'sslserver', '-verify_hostname', DNS, '-x509_strict', file(issued.certPem)])
      expect(r.out).toContain(': OK')
    }
  })

  test.skipIf(!HAS_OPENSSL)('come from a CA openssl made (real-world subject encodings), and chain through an intermediate', () => {
    const keyFile = join(dir, 'openssl-ca.key')
    const certFile = join(dir, 'openssl-ca.crt')
    expect(openssl(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', keyFile]).code).toBe(0)
    // A configuration of its own: with the system's and `-addext`, the Intel macOS runner's OpenSSL 1.1.1 wrote
    // basicConstraints twice, and the CA read as no CA (DSK-12, #560; run 48818417211)
    const configFile = join(dir, 'openssl-ca.cnf')
    writeFileSync(configFile, '[req]\ndistinguished_name = dn\n[dn]\n[ca]\nbasicConstraints = critical,CA:TRUE,pathlen:1\nkeyUsage = critical,keyCertSign,cRLSign\nsubjectKeyIdentifier = hash\nauthorityKeyIdentifier = keyid:always\n')
    const made = openssl(['req', '-config', configFile, '-extensions', 'ca', '-x509', '-new', '-key', keyFile, '-sha256', '-days', '30', '-subj', '/C=IN/O=Nexgile/OU=Ops/CN=Nexgile Internal CA', '-out', certFile])
    expect(made.code).toBe(0)
    const opensslCa = loadRunnerCa(readFileSync(certFile, 'utf8'), readFileSync(keyFile, 'utf8'))
    expect(opensslCa.certificate.basicConstraints).toEqual({ ca: true, pathLen: 1, critical: true })
    const issued = issueLeaf(opensslCa, { dnsName: DNS, validHours: 24 }, Date.now())
    expect(openssl(['verify', '-CAfile', certFile, '-purpose', 'sslserver', '-verify_hostname', DNS, '-x509_strict', file(issued.certPem)]).out).toContain(': OK')

    // An intermediate under it: the leaf PEM carries the intermediate, so a client that trusts only the root verifies.
    const inter = createRunnerCa({ commonName: 'Nexgile runners intermediate', issuer: opensslCa, notAfter: new Date(Date.now() + 20 * 86_400_000) })
    const interCa = loadRunnerCa(inter.certPem, inter.keyPem)
    expect(interCa.selfIssued).toBe(false)
    const chained = issueLeaf(interCa, { dnsName: DNS, validHours: 24 }, Date.now())
    const [leafDer, interDer] = pemBlocks(chained.certPem, 'CERTIFICATE')
    expect(interDer && hex(interDer)).toBe(hex(new Uint8Array(new X509Certificate(inter.certPem).raw)))
    const leafOnly = file(`-----BEGIN CERTIFICATE-----\n${Buffer.from(leafDer!).toString('base64')}\n-----END CERTIFICATE-----\n`)
    const r = openssl(['verify', '-CAfile', certFile, '-untrusted', file(inter.certPem), '-purpose', 'sslserver', '-verify_hostname', DNS, '-x509_strict', leafOnly])
    expect(r.out).toContain(': OK')
  })
})

describe('refusals', () => {
  const good = createRunnerCa({ commonName: 'Good CA' })

  test('a key that matches no certificate of the file', () => {
    const other = createRunnerCa({ commonName: 'Other CA' })
    refuses(() => loadRunnerCa(good.certPem, other.keyPem), /do not match/)
  })

  test('an expired CA and one not valid yet', () => {
    const expired = createRunnerCa({ commonName: 'Old CA', notBefore: new Date('2020-01-01T00:00:00Z'), notAfter: new Date('2021-01-01T00:00:00Z') })
    refuses(() => loadRunnerCa(expired.certPem, expired.keyPem), /expired on 2021-01-01/)
    const future = createRunnerCa({ commonName: 'Future CA', notBefore: new Date(Date.now() + 86_400_000), notAfter: new Date(Date.now() + 2 * 86_400_000) })
    refuses(() => loadRunnerCa(future.certPem, future.keyPem), /not valid until/)
  })

  test('a certificate without the CA basic constraint, and one whose key usage lacks keyCertSign', () => {
    const notCa = createRunnerCa({ commonName: 'Leafy', ca: false })
    refuses(() => loadRunnerCa(notCa.certPem, notCa.keyPem), /not a certificate authority/)
    const noSign = createRunnerCa({ commonName: 'No sign', keyUsage: [KEY_USAGE.digitalSignature] })
    refuses(() => loadRunnerCa(noSign.certPem, noSign.keyPem), /keyCertSign/)
  })

  test('key types other than P-256, P-384 and RSA of 2048 bits or more, and text that is no key or certificate', () => {
    const cert = good.certPem
    const ed = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    refuses(() => loadRunnerCa(cert, ed), /ed25519/)
    const k1 = generateKeyPairSync('ec', { namedCurve: 'secp521r1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    refuses(() => loadRunnerCa(cert, k1), /curve/)
    const rsa1024 = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    refuses(() => loadRunnerCa(cert, rsa1024), /2048/)
    refuses(() => loadRunnerCa(cert, 'not a key'), /not a PEM private key/)
    refuses(() => loadRunnerCa('no certificate here', good.keyPem), /no PEM certificate/)
  })

  test('a leaf ends with a CA that expires sooner, and none is issued in the CA’s last hour', () => {
    const notAfterOf = (m: { certPem: string }) => new Date(new X509Certificate(m.certPem).validTo).getTime()
    // The adapter asks 720 h of a CA that has 10 days left: the leaf ends when the CA does (no create is refused).
    const tenDays = createRunnerCa({ commonName: 'Ten days CA', notAfter: new Date(Math.floor((Date.now() + 10 * 86_400_000) / 1000) * 1000) })
    const ca = loadRunnerCa(tenDays.certPem, tenDays.keyPem)
    const caTo = ca.certificate.notAfter.getTime()
    expect(notAfterOf(issueLeaf(ca, { dnsName: DNS, validHours: 720 }, Date.now()))).toBe(caTo)
    // Shorter than what is left: as asked.
    const now = Date.now()
    expect(notAfterOf(issueLeaf(ca, { dnsName: DNS, validHours: 3 }, now))).toBe(Math.floor((now + 3 * 3_600_000) / 1000) * 1000)
    // Exactly MIN_LEAF_HOURS left: issued, ending with the CA; a second less: refused, saying to renew the CA.
    expect(MIN_LEAF_HOURS).toBe(1)
    expect(notAfterOf(issueLeaf(ca, { dnsName: DNS, validHours: 720 }, caTo - 3_600_000))).toBe(caTo)
    const err = refuses(() => issueLeaf(ca, { dnsName: DNS, validHours: 720 }, caTo - 3_600_000 + 1000), /less than 1 h from now, so no runner certificate is issued; renew the CA/)
    expect(err).toBeInstanceOf(RunnerHostError)
    expect((err as RunnerHostError).code).toBe('invalid')
  })

  test('leaves outside 1 to MAX_VALID_HOURS hours', () => {
    const goodCa = loadRunnerCa(good.certPem, good.keyPem)
    for (const validHours of [0, 1.5, -1, MAX_VALID_HOURS + 1]) refuses(() => issueLeaf(goodCa, { dnsName: DNS, validHours }, Date.now()), /validHours/)
  })

  test('names that are not lower-case DNS names', () => {
    const ca = loadRunnerCa(good.certPem, good.keyPem)
    for (const dnsName of ['', 'UPPER.example.internal', '*.example.internal', 'a..b', '-a.example', 'a b.example', `${'a'.repeat(64)}.example`, 'x.example.', '_runner.example.internal', 'runner_1.example.internal']) {
      refuses(() => issueLeaf(ca, { dnsName, validHours: 1 }, Date.now()), /lower-case DNS name/)
    }
  })

  test("a later label may hold `_`: a Fly.io Machine's name, <sandbox>.<key>.kv._metadata.<app>.internal", () => {
    const ca = loadRunnerCa(good.certPem, good.keyPem)
    const dnsName = 'nexgile-runner-0a1b2c3d-1111-4222-8333-944455556666.nexgile_sandbox.kv._metadata.nexgile-staging-runners.internal'
    const x = new X509Certificate(issueLeaf(ca, { dnsName, validHours: 1 }, Date.now()).certPem)
    expect(x.subjectAltName).toBe(`DNS:${dnsName}`)
    expect(x.checkHost(dnsName)).toBe(dnsName)
  })

  test('errors never carry key material', () => {
    const other = createRunnerCa({ commonName: 'Other CA' })
    const messages: string[] = []
    for (const fn of [() => loadRunnerCa(good.certPem, other.keyPem), () => loadRunnerCa('x', other.keyPem), () => loadRunnerCa(good.certPem, other.keyPem.replace('A', '!'))]) {
      try {
        fn()
      } catch (err) {
        messages.push((err as Error).message)
      }
    }
    expect(messages).toHaveLength(3)
    const keyBody = other.keyPem.split('\n')[1] as string
    for (const m of messages) {
      expect(m).not.toContain('PRIVATE KEY')
      expect(m).not.toContain(keyBody.slice(0, 16))
    }
  })
})

describe('RunnerCaIssuer', () => {
  /**
   * Writes `text` over `path` and moves its modified time on, as a rotation minutes apart would. The issuer sees a
   * change by the files' inode, size and modified time; Windows can give writes a few milliseconds apart the same
   * modified time, and a new key is the size of the old one (windows-latest, Tests run 48744192530).
   */
  let modified = Date.now()
  const rewrite = (path: string, text: string) => {
    writeFileSync(path, text)
    const at = new Date((modified += 60_000))
    utimesSync(path, at, at)
  }

  test('issues from the files, reads them again after a rotation, and fails closed on a broken pair', async () => {
    const first = createRunnerCa({ commonName: 'First CA' })
    const certFile = file(first.certPem)
    const keyFile = file(first.keyPem)
    const issuer = new RunnerCaIssuer({ certFile, keyFile })
    expect(issuer.expiresAt?.getTime()).toBe(new Date(new X509Certificate(first.certPem).validTo).getTime())
    const a = await issuer.issue({ runnerInstanceId: 'x', dnsName: DNS, validHours: 24 }, call)
    expect(new X509Certificate(a.certPem).verify(new X509Certificate(first.certPem).publicKey)).toBe(true)

    // Rotation: the file holds the new and the old certificate, the key is the new one.
    const second = createRunnerCa({ commonName: 'Second CA' })
    rewrite(certFile, second.certPem + first.certPem)
    rewrite(keyFile, second.keyPem)
    // The expiry gauge reads the files as they are now, before any issue.
    expect(issuer.expiresAt?.getTime()).toBe(new Date(new X509Certificate(second.certPem).validTo).getTime())
    const b = await issuer.issue({ runnerInstanceId: 'x', dnsName: DNS, validHours: 24 }, call)
    expect(new X509Certificate(b.certPem).verify(new X509Certificate(second.certPem).publicKey)).toBe(true)
    expect(pemBlocks(b.caPem, 'CERTIFICATE')).toHaveLength(2)

    // A half-written rotation (new certificate, old key): refused, and the previous pair is not used either.
    const third = createRunnerCa({ commonName: 'Third CA' })
    rewrite(certFile, third.certPem)
    const err = await issuer.issue({ runnerInstanceId: 'x', dnsName: DNS, validHours: 24 }, call).catch((e) => e)
    expect(err).toBeInstanceOf(RunnerHostError)
    expect(err.code).toBe('invalid')
    expect(err.message).toContain('do not match')
    expect(issuer.expiresAt).toBeNull()
    rewrite(keyFile, third.keyPem)
    const c = await issuer.issue({ runnerInstanceId: 'x', dnsName: DNS, validHours: 24 }, call)
    expect(new X509Certificate(c.certPem).verify(new X509Certificate(third.certPem).publicKey)).toBe(true)
  })

  test('refuses to start on unusable files, and answers timeout once the deadline passed', async () => {
    refuses(() => new RunnerCaIssuer({ certFile: join(dir, 'missing.crt'), keyFile: join(dir, 'missing.key') }), /cannot read the CA certificate file/)
    const ca = createRunnerCa({ commonName: 'CA' })
    const other = createRunnerCa({ commonName: 'Other' })
    refuses(() => new RunnerCaIssuer({ certFile: file(ca.certPem), keyFile: file(other.keyPem) }), /runner CA: the CA key does not belong/)
    const issuer = new RunnerCaIssuer({ certFile: file(ca.certPem), keyFile: file(ca.keyPem) })
    const controller = new AbortController()
    controller.abort()
    const err = await issuer.issue({ runnerInstanceId: 'x', dnsName: DNS, validHours: 1 }, { signal: controller.signal }).catch((e) => e)
    expect(err).toBeInstanceOf(RunnerHostError)
    expect(err.code).toBe('timeout')
  })

  test('refuses to issue once the CA has expired, though it loaded while valid', async () => {
    const ca = createRunnerCa({ commonName: 'CA', notAfter: new Date(Date.now() + 3_600_000) })
    let clock = Date.now()
    const issuer = new RunnerCaIssuer({ certFile: file(ca.certPem), keyFile: file(ca.keyPem), now: () => clock })
    clock += 2 * 3_600_000
    const err = await issuer.issue({ runnerInstanceId: 'x', dnsName: DNS, validHours: 1 }, call).catch((e) => e)
    expect(err).toBeInstanceOf(RunnerHostError)
    expect(err.message).toContain('not valid now')
  })
})
