/**
 * DSK-15: the Ed25519 check runs under the Electron the app ships, not only under Bun. Electron builds Node against
 * BoringSSL, so update-signature.ts and update-verify.ts are bundled and run with ELECTRON_RUN_AS_NODE=1 by
 * node_modules/electron's binary: a signed list is made and checked there, over HTTP, as the main process does.
 * Skipped, with the reason printed, when the Electron binary is not installed (ELECTRON_SKIP_BINARY_DOWNLOAD).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const REPO = resolve(import.meta.dir, '../../../../..')
const ELECTRON_DIR = join(REPO, 'node_modules', 'electron')

function electronBinary(): string | null {
  try {
    const relative = readFileSync(join(ELECTRON_DIR, 'path.txt'), 'utf-8').trim()
    const binary = join(ELECTRON_DIR, 'dist', relative)
    return existsSync(binary) ? binary : null
  } catch {
    return null
  }
}

const binary = electronBinary()
if (!binary) console.log(`[update-verify-electron] skipped: no Electron binary under ${ELECTRON_DIR} (bun install downloads it unless ELECTRON_SKIP_BINARY_DOWNLOAD is set)`)

const dir = mkdtempSync(join(tmpdir(), 'nexgile-update-verify-electron-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Runs inside Electron: signs a list with a new key, serves it, and checks a good, a changed and a foreign download. */
const RUNNER = String.raw`
const { generateKeyPairSync, createHash, sign, verify } = require('crypto')
const { mkdtempSync, writeFileSync, readFileSync } = require('fs')
const { tmpdir } = require('os')
const { join } = require('path')
const http = require('http')
const lib = require(process.argv[2])

;(async () => {
  const out = { electron: process.versions.electron, runAsNode: process.env.ELECTRON_RUN_AS_NODE }
  // The issue's own one-liner
  const k = generateKeyPairSync('ed25519')
  out.oneLiner = verify(null, Buffer.from('x'), k.publicKey, sign(null, Buffer.from('x'), k.privateKey))

  const work = mkdtempSync(join(tmpdir(), 'nexgile-electron-check-'))
  const keysDir = join(work, 'keys')
  require('fs').mkdirSync(keysDir)
  const pair = generateKeyPairSync('ed25519')
  const other = generateKeyPairSync('ed25519')
  const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const keyId = lib.updateKeyId(publicPem)
  writeFileSync(join(keysDir, keyId + '.pem'), publicPem)

  const pkg = Buffer.from('the 0.16.1 package')
  const file = join(work, 'Nexgile-Code-x64.deb')
  writeFileSync(file, pkg)
  const sums = createHash('sha256').update(pkg).digest('hex') + '  Nexgile-Code-x64.deb\n'
  const signatures = {
    good: lib.signUpdateSums(lib.updateSigningKey(pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()), '0.16.1', sums),
    other: lib.signUpdateSums(other.privateKey, '0.16.1', sums),
  }
  let served = 'good'
  const server = http.createServer((req, res) => {
    if (req.url === '/releases/0.16.1/SHA256SUMS') return res.end(sums)
    if (req.url === '/releases/0.16.1/SHA256SUMS.sig') return res.end(signatures[served])
    res.statusCode = 404
    res.end()
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const releasesUrl = 'http://127.0.0.1:' + server.address().port + '/releases'
  const check = () => lib.verifyDownloadedUpdate({ downloadedFile: file, fileName: 'Nexgile-Code-x64.deb', version: '0.16.1', releasesUrl, keysDir })

  out.good = await check()
  writeFileSync(file, Buffer.concat([pkg, Buffer.from('!')]))
  out.changed = await check()
  writeFileSync(file, pkg)
  served = 'other'
  out.foreign = await check()
  out.keyId = keyId
  server.close()
  console.log('RESULT ' + JSON.stringify(out))
})().catch(error => { console.error(error); process.exit(1) })
`

describe.skipIf(!binary)('the update check under Electron (ELECTRON_RUN_AS_NODE=1)', () => {
  it('signs and checks with node:crypto Ed25519 under BoringSSL: a good download passes, a changed or foreign one fails', async () => {
    const entry = join(dir, 'entry.ts')
    writeFileSync(entry, [
      `export { verifyDownloadedUpdate } from ${JSON.stringify(join(REPO, 'packages/shared/src/version/update-verify.ts'))}`,
      `export { signUpdateSums, updateKeyId, updateSigningKey } from ${JSON.stringify(join(REPO, 'packages/shared/src/version/update-signature.ts'))}`,
    ].join('\n'))
    const built = await Bun.build({ entrypoints: [entry], outdir: join(dir, 'out'), target: 'node', format: 'cjs', naming: 'update-check.cjs' })
    expect(built.success).toBe(true)
    const runner = join(dir, 'runner.cjs')
    writeFileSync(runner, RUNNER)

    const run = spawnSync(binary!, [runner, join(dir, 'out', 'update-check.cjs')], {
      encoding: 'utf-8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 60_000,
    })
    const line = run.stdout.split('\n').find(l => l.startsWith('RESULT '))
    expect([run.status, line ? 'result' : run.stderr.slice(0, 2000)]).toEqual([0, 'result'])
    const result = JSON.parse(line!.slice('RESULT '.length))
    const shipped = JSON.parse(readFileSync(join(ELECTRON_DIR, 'package.json'), 'utf-8')).version
    expect(result.electron).toBe(shipped)
    expect(result.runAsNode).toBe('1')
    expect(result.oneLiner).toBe(true)
    expect(result.good).toMatchObject({ ok: true, keyId: result.keyId })
    expect(result.changed).toMatchObject({ ok: false, reason: 'hash-mismatch' })
    expect(result.foreign).toMatchObject({ ok: false, reason: 'signature-invalid' })
  }, 90_000)
})
