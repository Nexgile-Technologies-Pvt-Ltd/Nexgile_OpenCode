/**
 * RUN-04 step 5: every save of the credential file is atomic (`credentials.enc.tmp-<pid>`, fsync,
 * rename), so a process killed during a save, or a full disk, leaves the previous file whole; a tmp
 * file left by a process that no longer runs is deleted at load.
 *
 * Each process is a subprocess because the credentials file path is resolved from NEXGILE_CONFIG_DIR
 * at import time. The full-disk case needs a 16 MiB tmpfs (root and `mount`); it says so and is skipped
 * where it cannot mount one.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'

const CREDENTIALS = pathToFileURL(join(import.meta.dir, '..', 'index.ts')).href

/** AES-256-GCM with a fixed test key, fail-closed like the cloud runner's protector. */
const AES_PROTECTOR = `(() => {
  const { createCipheriv, createDecipheriv, randomBytes } = require('crypto')
  const key = Buffer.alloc(32, 0x33)
  return {
    name: 'test-aes', failClosed: true,
    encrypt: (s) => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); const ct = Buffer.concat([c.update(s, 'utf8'), c.final()]); return Buffer.concat([iv, ct, c.getAuthTag()]) },
    decrypt: (b) => { const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(b.length - 16)); return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString('utf8') },
  }
})()`

const prelude = `
  import { getCredentialManager, setOsSecretProtector } from '${CREDENTIALS}'
  setOsSecretProtector(${AES_PROTECTOR})
  const id = { type: 'llm_api_key', connectionSlug: 'anthropic' }
`

function run(configDir: string, body: string): { code: number; out: string; err: string } {
  const proc = Bun.spawnSync([process.execPath, '--eval', `${prelude}\n${body}`], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
  return { code: proc.exitCode ?? -1, out: proc.stdout.toString().trim(), err: proc.stderr.toString() }
}

const readBack = (dir: string) => {
  const r = run(dir, `
    const v = (await getCredentialManager().get(id))?.value ?? null
    const s = await getCredentialManager().getProtectionStatus()
    console.log(JSON.stringify({ v: v === null ? null : v.slice(0, 40), mode: s.mode }))
  `)
  if (r.code !== 0) throw new Error(r.err)
  return JSON.parse(r.out.split('\n').at(-1)!) as { v: string | null; mode: string }
}

describe('atomic saves of the credential file', () => {
  it('a process killed with SIGKILL during a save loop, 20 times: the file always decrypts to a store written whole', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-atomic-kill-'))
    // A store of about 600 KB, so a kill lands inside a write often
    const loop = `
      const pad = 'x'.repeat(600 * 1024)
      for (let n = 1; ; n++) {
        await getCredentialManager().set(id, { value: 'v-' + n + '-' + pad })
        console.log('saved ' + n)
      }
    `
    let previous: number | null = null
    const lastSeen: number[] = []
    for (let i = 0; i < 20; i++) {
      const child = Bun.spawn([process.execPath, '--eval', `${prelude}\n${loop}`], { env: { ...process.env, NEXGILE_CONFIG_DIR: dir }, stdout: 'pipe', stderr: 'pipe' })
      let text = ''
      const reader = (async () => { for await (const chunk of child.stdout) text += new TextDecoder().decode(chunk) })()
      // Wait for the first finished save of this run, then kill at a random moment
      const end = performance.now() + 15_000
      while (!/saved \d+/.test(text) && performance.now() < end) await Bun.sleep(5)
      expect(text).toMatch(/saved \d+/)
      await Bun.sleep(Math.floor(Math.random() * 120))
      child.kill('SIGKILL')
      await child.exited
      await reader.catch(() => {})
      const saved = [...text.matchAll(/saved (\d+)/g)].map(m => Number(m[1]))
      const last = saved.at(-1)!
      const back = readBack(dir)
      expect(back.mode).toBe('os-keychain')
      // The last save it reported, or the one after it (renamed just before the kill)
      const n = Number(/^v-(\d+)-/.exec(back.v ?? '')?.[1])
      expect([last, last + 1]).toContain(n)
      lastSeen.push(n)
      // The reader removed the killed process's tmp file; nothing was moved aside
      expect(readdirSync(dir).filter(name => name !== 'credentials.enc' && name.startsWith('credentials.enc'))).toEqual([])
      previous = n
    }
    console.log(`[os-protected-atomic] 20 kills, read back: ${lastSeen.join(', ')}`)
    expect(previous).not.toBeNull()
  }, 180_000)

  it('deletes a leftover tmp file of a process that no longer runs, and keeps one of a process that does', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-atomic-tmp-'))
    expect(run(dir, `await getCredentialManager().set(id, { value: 'sk-1' })`).code).toBe(0)
    const dead = spawnSync('true').pid! // has exited
    writeFileSync(join(dir, `credentials.enc.tmp-${dead}`), 'half a file')
    writeFileSync(join(dir, `credentials.enc.tmp-${process.pid}`), 'in flight elsewhere')
    expect(readBack(dir)).toEqual({ v: 'sk-1', mode: 'os-keychain' })
    expect(existsSync(join(dir, `credentials.enc.tmp-${dead}`))).toBe(false)
    expect(existsSync(join(dir, `credentials.enc.tmp-${process.pid}`))).toBe(true)
  })

  const mountPoint = mkdtempSync(join(tmpdir(), 'nexgile-atomic-full-'))
  const mounted = process.platform === 'linux' && process.getuid?.() === 0 && spawnSync('mount', ['-t', 'tmpfs', '-o', 'size=16m,mode=0700', 'tmpfs', mountPoint]).status === 0
  afterAll(() => {
    if (mounted) spawnSync('umount', [mountPoint])
    rmSync(mountPoint, { recursive: true, force: true })
  })
  if (!mounted) console.log('[os-protected-atomic] full-disk case skipped: cannot mount a tmpfs here (needs root on Linux)')

  it.skipIf(!mounted)('a full disk (16 MiB tmpfs at 100%): the save fails with an error, the previous file is unchanged, and it succeeds once space is free', () => {
    const dir = join(mountPoint, 'config')
    mkdirSync(dir)
    expect(run(dir, `await getCredentialManager().set(id, { value: 'sk-before-full' })`).code).toBe(0)
    const before = readFileSync(join(dir, 'credentials.enc'))
    // Fill the disk
    const filler = join(mountPoint, 'filler')
    spawnSync('dd', ['if=/dev/zero', `of=${filler}`, 'bs=1M', 'count=32'], { stdio: 'ignore' })
    const failed = run(dir, `
      try { await getCredentialManager().set(id, { value: 'sk-after-full-' + 'y'.repeat(64 * 1024) }); console.log('written') }
      catch (e) { console.log('error: ' + (e.code ?? '') + ' ' + e.message) }
    `)
    expect(failed.code).toBe(0)
    expect(failed.out).toMatch(/^error: ENOSPC/m)
    expect(readFileSync(join(dir, 'credentials.enc')).equals(before)).toBe(true)
    expect(readdirSync(dir).filter(n => n.includes('.tmp-'))).toEqual([])
    expect(readBack(dir)).toEqual({ v: 'sk-before-full', mode: 'os-keychain' })
    // Space again: the same save works
    rmSync(filler)
    const ok = run(dir, `await getCredentialManager().set(id, { value: 'sk-after-full' }); console.log('written')`)
    expect(ok.out).toBe('written')
    expect(readBack(dir).v).toBe('sk-after-full')
  })
})
