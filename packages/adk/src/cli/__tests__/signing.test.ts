import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { buildCli, type TestCli } from './cli.ts'
import { refund } from './exit-codes.ts'

const onUnix = test.skipIf(process.platform === 'win32')
const BY = ['--released-by', 'person:mia@acme.test']

let cli: TestCli
let cwd: string
let n = 0
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())
beforeEach(() => {
  cwd = join(cli.folder, `test ${++n}`)
  mkdirSync(cwd)
})
const call = (...args: string[]) => cli.call(args, { cwd })
const good = async (...args: string[]) => {
  const ended = await call(...args, '--json')
  if (ended.exit !== 0) throw new Error(`${args.join(' ')} ended with ${ended.exit}: ${ended.out}${ended.error}`)
  return ended.json
}
const read = (path: string) => readFileSync(join(cwd, path), 'utf8')

test('from init to verify in an empty folder', async () => {
  await good('init', 'my-agent')
  await good('check', 'my-agent')
  const built = await good('build', 'my-agent')
  const key = await good('keygen', 'keys/mine.pem')
  const signed = await good('sign', 'my-agent', ...BY, '--key-file', 'keys/mine.pem')
  expect(signed).toMatchObject({ name: 'my-agent', version: '0.1.0', digest: built.digest, released_by: 'person:mia@acme.test', test_report: false, release: 'my-agent/.nexgile/my-agent-0.1.0.release.tar.gz' })
  const verified = await good('verify', signed.release, '--public-key', key.public_key_file)
  expect(verified).toEqual({ ok: true, name: 'my-agent', version: '0.1.0', digest: built.digest, time: signed.time, released_by: 'person:mia@acme.test', test_report: false, signed_by: [{ key_id: key.key_id, public_key_file: 'keys/mine.pem.pub' }] })
  // signing changed nothing in the package
  expect((await good('build', 'my-agent')).digest).toBe(built.digest)
})

describe('keygen', () => {
  onUnix('only the owner may read the private key, whatever this machine gives to new files', () => {
    for (const mask of ['000', '022', '077']) {
      const { status } = spawnSync('sh', ['-c', `umask ${mask}; node "${cli.program}" keygen ${mask}.pem`], { cwd })
      expect({ status, mode: (statSync(join(cwd, `${mask}.pem`)).mode & 0o777).toString(8) }).toEqual({ status: 0, mode: '600' })
    }
    expect(readdirSync(cwd).filter((name) => name.startsWith('.'))).toEqual([])
  })

  test('refuses when either of the two files is there, and changes neither', async () => {
    writeFileSync(join(cwd, 'a.pem'), 'mine')
    writeFileSync(join(cwd, 'b.pem.pub'), 'mine')
    for (const name of ['a.pem', 'b.pem']) expect((await call('keygen', name)).exit).toBe(1)
    expect(readdirSync(cwd).sort()).toEqual(['a.pem', 'b.pem.pub'])
    expect([read('a.pem'), read('b.pem.pub')]).toEqual(['mine', 'mine'])
  })

  test('two at the same moment: one makes the pair, and it fits together', async () => {
    refund(join(cwd, 'p'))
    const ends = await Promise.all(Array.from({ length: 6 }, () => call('keygen', 'k.pem')))
    expect(ends.map(({ exit }) => exit).sort()).toEqual([0, 1, 1, 1, 1, 1])
    const { release } = await good('sign', 'p', ...BY, '--key-file', 'k.pem')
    await good('verify', release, '--public-key', 'k.pem.pub')
  })

  test('says neither the private key nor a part of it', async () => {
    const { out, error } = await call('keygen', 'k.pem', '--json')
    const inner = read('k.pem').split('\n')[1]!
    expect(out + error).not.toContain(inner.slice(20))
    expect(error + out).toContain(read('k.pem.pub').split('\n')[1]!)
  })
})

describe('sign', () => {
  beforeEach(async () => {
    refund(join(cwd, 'p'))
    await good('keygen', 'k.pem')
  })

  test('takes the key from a variable, and a key of openssl', async () => {
    const signed = await cli.call(['sign', 'p', ...BY, '--json'], { cwd, env: { NEXGILE_SIGNING_KEY: read('k.pem') } })
    expect(signed.exit).toBe(0)
    await good('verify', signed.json.release, '--public-key', 'k.pem.pub')
    const made = spawnSync('openssl', ['genpkey', '-algorithm', 'ed25519', '-out', 'o.pem'], { cwd })
    if (made.status !== 0) return
    spawnSync('openssl', ['pkey', '-in', 'o.pem', '-pubout', '-out', 'o.pub'], { cwd })
    const { release } = await good('sign', 'p', ...BY, '--key-file', 'o.pem', '--out', 'o.tar.gz')
    await good('verify', release, '--public-key', 'o.pub')
  })

  test('never prints a key, also when it cannot be used', async () => {
    for (const key of ['hidden-word', '-----BEGIN PRIVATE KEY-----\nhidden-word\n-----END PRIVATE KEY-----', '-----BEGIN ENCRYPTED PRIVATE KEY-----\nhidden-word\n-----END ENCRYPTED PRIVATE KEY-----', read('k.pem.pub')]) {
      const { exit, out, error } = await cli.call(['sign', 'p', ...BY], { cwd, env: { NEXGILE_SIGNING_KEY: key, NEXGILE_DEBUG: '1' } })
      expect({ exit, out, says: error.startsWith('NEXGILE_SIGNING_KEY: This ') }).toEqual({ exit: 1, out: '', says: true })
      expect(error).not.toContain('hidden-word')
    }
  })

  test('refuses a package with an error, a person that is none, and a report that is not there; then there is no release', async () => {
    const cases: Array<[string[], number, string]> = [
      [['sign', 'p', '--key-file', 'k.pem'], 2, 'Say who releases it'],
      [['sign', 'p', '--key-file', 'k.pem', '--released-by', 'mia@acme.test'], 2, 'written as person:mia@acme.test'],
      [['sign', 'p', '--key-file', 'k.pem', '--released-by', 'role:finance'], 2, 'written as person:mia@acme.test'],
      [['sign', 'p', '--key-file', 'nowhere.pem', ...BY], 2, 'There is no file nowhere.pem'],
      [['sign', 'p', '--key-file', 'p', ...BY], 2, 'p is no file'],
      [['sign', 'p', '--key-file', 'k.pem', '--report', 'nowhere.json', ...BY], 2, 'There is no file nowhere.json'],
      [['sign', 'p', '--key-file', 'k.pem', '--out', 'p/release.tar.gz', ...BY], 2, 'would become a part of the package'],
    ]
    for (const [args, exit, says] of cases) {
      const ended = await call(...args)
      expect({ args, exit: ended.exit, says: ended.error.includes(says) }).toEqual({ args, exit, says: true })
    }
    writeFileSync(join(cwd, 'p', 'models.yaml'), 'models: 3\n')
    const ended = await call('sign', 'p', '--key-file', 'k.pem', ...BY)
    expect(ended.exit).toBe(1)
    expect(ended.error).toStartWith('p/models.yaml:1:9 wrong_type models: ')
    expect(readdirSync(join(cwd, 'p'))).not.toContain('.nexgile')
  })

  onUnix('says when others may read the private key', async () => {
    expect((await call('sign', 'p', ...BY, '--key-file', 'k.pem')).error).not.toContain('chmod')
    chmodSync(join(cwd, 'k.pem'), 0o644)
    expect((await call('sign', 'p', ...BY, '--key-file', 'k.pem')).error).toContain('Others on this machine may read k.pem. Make it yours alone: chmod 600 k.pem')
  })
})

describe('verify', () => {
  test('refuses what was changed, with the reason of the format', async () => {
    refund(join(cwd, 'p'))
    await good('keygen', 'k.pem')
    writeFileSync(join(cwd, 'report.json'), '{"passed":2}')
    const { release } = await good('sign', 'p', ...BY, '--key-file', 'k.pem', '--report', 'report.json', '--out', 'r.tar.gz')
    expect((await good('verify', release, '--public-key', 'k.pem.pub', '--require-report')).test_report).toBe(true)
    const tar = gunzipSync(readFileSync(join(cwd, 'r.tar.gz')))
    const change = (from: string, to: string) => {
      const changed = Buffer.from(tar)
      const at = changed.indexOf(from)
      if (at < 0) throw new Error(`${from} is not there`)
      changed.write(to, at)
      const archive = gzipSync(changed)
      // the library writes the system into the head, and a release says the same on each
      archive[9] = 3
      writeFileSync(join(cwd, 'changed.tar.gz'), archive)
    }
    const reasonOf = async (...more: string[]) => (await call('verify', 'changed.tar.gz', '--public-key', 'k.pem.pub', '--json', ...more)).json.reason
    change('you never decide', 'you always decid')
    expect(await reasonOf()).toBe('digest_differs')
    change('"passed":2', '"passed":9')
    expect(await reasonOf()).toBe('digest_differs')
    writeFileSync(join(cwd, 'changed.tar.gz'), readFileSync(join(cwd, 'r.tar.gz')).subarray(0, 900))
    expect(await reasonOf()).toBe('not_a_release')
    // packed, but not signed
    await good('build', 'p', '--out', 'changed.tar.gz')
    expect(await reasonOf()).toBe('not_a_release')
    await good('sign', 'p', ...BY, '--key-file', 'k.pem', '--out', 'changed.tar.gz')
    expect(await reasonOf()).toBeUndefined()
    expect(await reasonOf('--require-report')).toBe('test_report_missing')
  })

  test('one good key among several is enough, and a key that is none is named', async () => {
    refund(join(cwd, 'p'))
    await Promise.all([good('keygen', 'a.pem'), good('keygen', 'b.pem')])
    const { release } = await good('sign', 'p', ...BY, '--key-file', 'b.pem')
    const { signed_by } = await good('verify', release, '--public-key', 'a.pem.pub', '--public-key', 'b.pem.pub')
    expect(signed_by.map((one: { public_key_file: string }) => one.public_key_file)).toEqual(['b.pem.pub'])
    const { exit, error } = await call('verify', release, '--public-key', 'b.pem')
    expect({ exit, error }).toEqual({ exit: 1, error: 'b.pem is no public Ed25519 key. Its file begins with "-----BEGIN PUBLIC KEY-----".\n' })
  })

  test('a file that is far too large is refused before it is read', async () => {
    await good('keygen', 'k.pem')
    cpSync(join(cwd, 'k.pem.pub'), join(cwd, 'large.tar.gz'))
    spawnSync(process.execPath, ['-e', `require('node:fs').truncateSync(${JSON.stringify(join(cwd, 'large.tar.gz'))}, 3e9)`])
    const { exit, json } = await call('verify', 'large.tar.gz', '--public-key', 'k.pem.pub', '--json')
    expect({ exit, code: json.error.code }).toEqual({ exit: 1, code: 'too_large' })
  })
})
