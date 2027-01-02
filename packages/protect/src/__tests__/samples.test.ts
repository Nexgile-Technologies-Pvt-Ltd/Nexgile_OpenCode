import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as jose from 'jose'
import { asText, type Checked, checkText, collected, lockFile, lockValue, type Locking, madeUpKeyText, madeUpPublicText, once, openFile, openValue, ProtectProblem, readSignedLetter, readSignedText, signText, utf8 } from '../index.ts'
import { bytesOf, fileOf, locking, partner, ring, ringOf, type Sample, SAMPLES, signing } from './support.ts'

/** What a sample gives: the clear text, or what is wrong with its signature. */
async function read({ does, way, key, more = {}, clear }: Sample, bytes: Uint8Array, keyed = key): Promise<string | null> {
  if (does === 'check') {
    const by = await signing(way as 'openpgp', { rings: [await ringOf(keyed, way), ...(more.also ? [await ringOf(more.also, way)] : [])] })
    if (more.isLetter) {
      const letter = await readSignedLetter(asText(bytes) ?? '', by)
      if (letter === null) return 'no letter'
      return letter.checked.valid ? letter.text : letter.checked.problem
    }
    if (more.isMessage) {
      let checked: Checked | null = null
      const text = await collected(readSignedText(once(bytes), by, (one) => (checked = one)))
      return checked!.valid ? asText(text!) : (checked as Checked | null)!.problem
    }
    const { valid, problem } = await checkText(once(utf8(clear)), bytes, by)
    return valid ? clear : problem
  }
  const by = await locking(way as 'openpgp', {
    rings: [await ringOf(keyed, way)], signer: more.signer ? await ringOf(more.signer, way) : null, boundTo: more.boundTo ?? null, layout: more.as ? { as: more.as, order: more.order } : null,
  })
  if (more.isFile || way === 'openpgp') return asText((await collected(openFile(fileOf(bytes), by, () => {})))!)
  const text = more.as ? Buffer.from(bytes).toString(more.as) : asText(bytes)!
  return asText((await openValue(text, by)).clear)
}
const refusedBy = async (work: Promise<unknown>): Promise<string> => work.then((value) => `gave ${String(value)}`, (error: unknown) => (error instanceof ProtectProblem ? error.code : `broke: ${String(error)}`))

test('there are more than twenty samples, of three programs and of each way', () => {
  expect(SAMPLES.length).toBeGreaterThanOrEqual(20)
  expect(new Set(SAMPLES.map(({ by }) => by.split(/[ ,(]/)[0]))).toEqual(new Set(['gpg', 'OpenSSL', 'Python']))
  expect(new Set(SAMPLES.map(({ way }) => way)).size).toBe(7)
})

for (const sample of SAMPLES) {
  describe(`${sample.id}, made by ${sample.by}`, () => {
    const bytes = bytesOf(sample.bytes)

    test('is read', async () => {
      expect(await read(sample, bytes)).toBe(sample.clear)
    })

    test('another key gives nothing', async () => {
      const got = await refusedBy(read(sample, bytes, 'nobody').then((text) => (text === sample.clear ? text : Promise.reject(new ProtectProblem('cannot_open', String(text))))))
      expect(['cannot_open', 'other_key']).toContain(got)
    })

    /** The clear text, or null when it was refused. Whatever else comes out is a mistake. */
    const wholeOrNothing = async (given: Uint8Array): Promise<boolean> => {
      const got = await read(sample, given).catch((error: unknown) => {
        if (error instanceof ProtectProblem) return null
        throw error
      })
      if (got !== null && got !== sample.clear) expect(sample.does === 'check' && !got.includes(sample.clear.slice(0, 10))).toBe(true)
      return got === sample.clear
    }

    test('one changed byte gives nothing, or the whole text when it stood where nothing of it is', async () => {
      const places = [...new Set(Array.from({ length: 120 }, (_, index) => Math.floor((index * bytes.length) / 120)))]
      let opened = 0
      for (const place of places) {
        const changed = bytes.slice()
        changed[place]! ^= 1
        if (await wholeOrNothing(changed)) opened++
      }
      // such as in the key of another reader, or in the line that says that a letter begins
      expect(opened).toBeLessThan(places.length * (['gpg-two-readers', 'gpg-beside-two'].includes(sample.id) ? 0.6 : 0.2))
    })

    test('a cut one gives nothing', async () => {
      for (const size of [0, 1, 10, Math.floor(bytes.length / 2), bytes.length - 3]) expect(await wholeOrNothing(bytes.slice(0, size))).toBe(false)
    })
  })
}

/** Programs that are not everywhere. Where one is missing, its samples above are what is left. */
const has = (program: string, ...args: string[]): boolean => spawnSync(program, args).status === 0
const PYTHON = ['python3', '/usr/local/bin/python3'].find((one) => has(one, '-c', 'import cryptography'))
const CLEAR = 'name;account;amount\nJörg Größe 🚀;DE02 1203 0000 0000 2020 51;4.711,00\n'

function withFolder<T>(work: (at: (name: string) => string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'protect-'))
  try {
    return work((name) => join(folder, name))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
const run = (program: string, args: readonly string[], input: string | Uint8Array = ''): { out: Buffer; says: string; isGood: boolean } => {
  const { status, stdout, stderr } = spawnSync(program, args, { input })
  return { out: stdout, says: stderr.toString(), isGood: status === 0 }
}

/** A path for the gpg that comes with Git for Windows. It is a program of Unix: `C:\a` would be a name below the folder that it runs in. */
const forGpg = (path: string): string => path.replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`).replaceAll('\\', '/')

describe.skipIf(!has('gpg', '--version'))('gpg reads ours', () => {
  const inGpg = <T>(work: (gpg: (args: readonly string[], input?: string | Uint8Array) => ReturnType<typeof run>, at: (name: string) => string) => T): T =>
    withFolder((at) => {
      const gpg = (args: readonly string[], input: string | Uint8Array = '') => run('gpg', ['--homedir', forGpg(at('')), '--batch', '--trust-model', 'always', ...args], input)
      for (const name of ['theirs', 'ours']) expect(gpg(['--import'], madeUpKeyText(name, 'openpgp')).isGood).toBe(true)
      return work(gpg, at)
    })

  test('a file and a text that are locked for its key and signed with ours', async () => {
    const by = await locking('openpgp', { rings: [await partner('openpgp', 'theirs')], signer: await ring('openpgp', 'ours') })
    const file = (await collected(lockFile(fileOf(CLEAR, 'Gehälter.csv'), by).bytes))!
    const { text } = await lockValue(utf8(CLEAR), by)
    inGpg((gpg) => {
      for (const locked of [file, text]) {
        const { out, says, isGood } = gpg(['--status-fd', '2', '--decrypt'], locked)
        expect(isGood).toBe(true)
        expect(out.toString()).toBe(CLEAR)
        expect(says).toContain('GOODSIG')
        expect(says).toContain('DECRYPTION_OKAY')
      }
    })
  })

  test('a signature beside a file, by two', async () => {
    const { signature } = await signText(once(utf8(CLEAR)), await signing('openpgp', { rings: [await ring('openpgp', 'ours'), await ring('openpgp', 'theirs')] }))
    inGpg((gpg, at) => {
      writeFileSync(at('file'), CLEAR)
      writeFileSync(at('file.asc'), signature)
      const { says, isGood } = gpg(['--status-fd', '2', '--verify', forGpg(at('file.asc')), forGpg(at('file'))])
      expect(isGood).toBe(true)
      expect(says.match(/GOODSIG/g)).toHaveLength(2)
    })
  })
})

describe.skipIf(!has('openssl', 'version'))('openssl reads ours', () => {
  test('one block of RSA', async () => {
    const { text } = await lockValue(utf8(CLEAR), await locking('rsa-oaep-256', { rings: [await partner('rsa-oaep-256', 'theirs')], layout: { as: 'base64' } }))
    withFolder((at) => {
      writeFileSync(at('key'), madeUpKeyText('theirs', 'rsa-oaep-256'))
      const { out } = run('openssl', ['pkeyutl', '-decrypt', '-inkey', at('key'), '-pkeyopt', 'rsa_padding_mode:oaep', '-pkeyopt', 'rsa_oaep_md:sha256'], Buffer.from(text, 'base64'))
      expect(out.toString()).toBe(CLEAR)
    })
  })

  for (const [way, options] of [
    ['rsa-sha256', ['dgst', '-sha256']], ['rsa-pss-sha256', ['dgst', '-sha256', '-sigopt', 'rsa_padding_mode:pss', '-sigopt', 'rsa_pss_saltlen:32']], ['ed25519', ['pkeyutl', '-rawin']],
  ] as const) {
    test(`a signature with ${way}`, async () => {
      const { signature } = await signText(once(utf8(CLEAR)), await signing(way))
      const open = await madeUpPublicText('ours', way)
      withFolder((at) => {
        writeFileSync(at('key'), open)
        writeFileSync(at('text'), CLEAR)
        writeFileSync(at('signature'), Buffer.from(signature, 'base64'))
        const args = way === 'ed25519' ? [...options, '-verify', '-pubin', '-inkey', at('key'), '-in', at('text'), '-sigfile', at('signature')] : [...options, '-verify', at('key'), '-signature', at('signature'), at('text')]
        const { out, isGood } = run('openssl', args)
        expect(out.toString()).toMatch(/Verified OK|Signature Verified Successfully/)
        expect(isGood).toBe(true)
      })
    })
  }

  test('a signature with HMAC', async () => {
    const { signature } = await signText(once(utf8(CLEAR)), await signing('hmac-sha256', { as: 'hex' }))
    expect(run('openssl', ['dgst', '-sha256', '-hmac', madeUpKeyText('ours', 'hmac-sha256')], CLEAR).out.toString().trim().split(' ').at(-1)).toBe(signature)
  })
})

describe.skipIf(PYTHON === undefined)('Python reads ours', () => {
  /** What the guide gives to a partner: a few lines that open a file of ours. */
  const SCRIPT = `
import base64, json, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
folder, key = sys.argv[1], AESGCM(bytes.fromhex(sys.argv[2]))
b64 = lambda text: base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))
data = open(folder + '/file', 'rb').read()
head, rest = data[:data.index(b'\\n') + 1], data[data.index(b'\\n') + 1:]
file = key.decrypt(rest[:12], rest[12:], head)
parts = open(folder + '/jwe').read().split('.')
value = key.decrypt(b64(parts[2]), b64(parts[3]) + b64(parts[4]), parts[0].encode())
own = bytes.fromhex(open(folder + '/own').read())
other = key.decrypt(own[:12], own[28:] + own[12:28], b'contract 4711')
print(json.dumps([one.decode() for one in [file, value, other]]))
`
  test('a file, a text, and a text in a layout of a partner', async () => {
    const by = await locking('aes-256-gcm')
    const file = (await collected(lockFile(fileOf(CLEAR), by).bytes))!
    const { text } = await lockValue(utf8(CLEAR), by)
    const own = await lockValue(utf8(CLEAR), { ...by, layout: { as: 'hex', order: ['nonce', 'tag', 'text'] }, boundTo: 'contract 4711' })
    withFolder((at) => {
      writeFileSync(at('file'), file)
      writeFileSync(at('jwe'), text)
      writeFileSync(at('own'), own.text)
      writeFileSync(at('open.py'), SCRIPT)
      const { out, says } = run(PYTHON!, ['-I', at('open.py'), at(''), madeUpKeyText('ours', 'aes-256-gcm')])
      expect(says).toBe('')
      expect(JSON.parse(out.toString())).toEqual([CLEAR, CLEAR, CLEAR])
    })
  })
})

test('a library for JWE and JWS reads ours, and we read what it has written', async () => {
  const aes = Buffer.from(madeUpKeyText('ours', 'aes-256-gcm'), 'hex')
  const by = await locking('aes-256-gcm')
  const { text, key } = await lockValue(utf8(CLEAR), by)
  const read = await jose.compactDecrypt(text, aes)
  expect([asText(read.plaintext), read.protectedHeader.kid]).toEqual([CLEAR, key])
  const theirs = await new jose.CompactEncrypt(utf8(CLEAR)).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).encrypt(aes)
  expect(asText((await openValue(theirs, by)).clear)).toBe(CLEAR)

  const rsa: Locking = await locking('rsa-oaep-256')
  const secret = await jose.importPKCS8(madeUpKeyText('ours', 'rsa-oaep-256'), 'RSA-OAEP-256')
  expect(asText((await jose.compactDecrypt((await lockValue(utf8(CLEAR), rsa)).text, secret)).plaintext)).toBe(CLEAR)

  for (const [way, alg] of [['rsa-sha256', 'RS256'], ['rsa-pss-sha256', 'PS256'], ['ed25519', 'EdDSA']] as const) {
    const signs = await signing(way, { as: 'jws' })
    const { signature } = await signText(once(utf8(CLEAR)), signs)
    const [head, , end] = signature.split('.')
    const { payload } = await jose.compactVerify(`${head}.${Buffer.from(CLEAR).toString('base64url')}.${end}`, await jose.importSPKI(await madeUpPublicText('ours', way), alg))
    expect(asText(payload)).toBe(CLEAR)
    const other = await new jose.CompactSign(utf8(CLEAR)).setProtectedHeader({ alg }).sign(await jose.importPKCS8(madeUpKeyText('ours', way), alg))
    expect(await checkText(once(utf8(CLEAR)), other, signs)).toMatchObject({ valid: true, problem: null })
    expect(await checkText(once(utf8(`${CLEAR} `)), other, signs)).toMatchObject({ valid: false, problem: 'changed' })
  }
})
