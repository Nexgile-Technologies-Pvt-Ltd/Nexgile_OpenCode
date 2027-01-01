/**
 * FIL-3 (#2024): the image `agent-office`, which is infra/Dockerfile.agent-runtime with LibreOffice in it, for the service that opens files of
 * old Office programs (docs/agents/files.md). image-rules.test.ts and image-notices.test.ts hold the rules of every image; this file starts the
 * service as an installation does, with no rights, a file system that is only read and no network, and gives it real files.
 *
 *   docker build -f infra/Dockerfile.agent-runtime --build-arg OFFICE=libreoffice --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/agent-office:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-office bun test ./infra/tests/
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { macroFile, OLD_OFFICE } from '../../packages/file-readers/src/testing/old-office-files.ts'
import { p, run, wordFile } from '../../packages/file-readers/src/testing/word-file.ts'
import { ROOT } from '../image-rules.ts'

const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-office')
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_OFFICE || 'nexgile/agent-office:dev'

test('infra/Dockerfile.agent-runtime: LibreOffice comes only when it is asked for, the same programs as in the image of Specs', () => {
  const packages = (file: string) => /libreoffice\) office="([^"]+)"/.exec(readFileSync(join(ROOT, file), 'utf8'))?.[1]
  const dockerfile = readFileSync(join(ROOT, 'infra/Dockerfile.agent-runtime'), 'utf8')
  expect(dockerfile).toContain('\nARG OFFICE=none\n')
  expect(packages('infra/Dockerfile.agent-runtime')).toMatch(/^libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui /)
  expect(packages('infra/Dockerfile.agent-runtime')).toBe(packages('infra/Dockerfile.api')!)
  // FIL-4: only this one prints
  expect(/ fonts="([^"]+)"; first="tini" ;;/.exec(dockerfile)?.[1]).toBe('fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core fonts-noto-cjk')
})

/** OpenShift gives the program a number that nobody knew before, without a name and a home, in the group 0. */
const STARTS = [{ as: 'its own user', user: '10001', options: [] }, { as: 'a user of OpenShift', user: '1000650000', options: ['--user', '1000650000:0', '--group-add', '1000650000'] }]
for (const { as, user, options } of STARTS) describe.skipIf(!ENABLED)(`the built image as ${as} (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 32 << 20 })
  const name = `agent-office-test-${process.pid}-${user}`
  const platform = ['--platform', ENABLED ? docker('image', 'inspect', IMAGE, '--format', '{{.Os}}/{{.Architecture}}').stdout.trim() : '']
  const folder = mkdtempSync(join(tmpdir(), 'agent-office-image-'))
  const key = crypto.randomUUID().replaceAll('-', '')
  const secrets = { OFFICE_KEY: key, OTHER_KEY: 'x'.repeat(32), DATABASE_URL: 'postgres://agents@database/agents', ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64') }
  const runtime = (its: string) => `address: http://127.0.0.1:4150
database:
  url: { env: DATABASE_URL }
objects: { folder: /var/lib/nexgile-agents }
encryptionKeys: [{ id: key-1, key: { env: ENCRYPTION_KEY } }]
signIn: { issuer: https://sign-in.example.test, clientId: agents }
office: { address: "http://127.0.0.1:4170", requireTls: false, key: { env: ${its} } }
areas:
  finance: { name: Finance, timeZone: Europe/Berlin, features: [files], roles: { administrator: { people: [owner@acme.test] } } }
`
  const font = (name: string) => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:cs="${name}"/>`
  const LETTER = wordFile({ body: [p(run('Dear Ms Jansen', font('Calibri'))), p(run('Yours sincerely', font('Cambria'))), p(run('Total', font('Arial'))), p(run('Order', font('Times New Roman'))), p('東京都のポンプ'), p('مضخة الماء'), p('पानी का पंप'), p('ปั๊มน้ำ')].join('') })
  /** A command beside the service, which asks it as the Runtime does. Only this one has the settings of a Runtime. */
  const beside = (...args: string[]) => docker('exec', ...Object.entries(secrets).flatMap(([one, value]) => ['-e', `${one}=${value}`]), name, 'nexgile-agent-runtime', ...args)

  beforeAll(async () => {
    writeFileSync(join(folder, 'office.yaml'), 'listen: 0.0.0.0:4170\nkey: { env: OFFICE_KEY }\n')
    writeFileSync(join(folder, 'runtime.yaml'), runtime('OFFICE_KEY'))
    writeFileSync(join(folder, 'other.yaml'), runtime('OTHER_KEY'))
    writeFileSync(join(folder, 'macro.odt'), macroFile('/tmp/macro-ran'))
    writeFileSync(join(folder, 'broken.doc'), readFileSync(join(OLD_OFFICE, 'terms.doc')).subarray(0, 3000))
    writeFileSync(join(folder, 'letter.docx'), LETTER)
    cpSync(OLD_OFFICE, folder, { recursive: true })
    chmodSync(folder, 0o755)
    const { status, stderr } = docker('run', '-d', '--name', name, ...platform, ...options, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--network', 'none', '-e', `OFFICE_KEY=${key}`, '-v', `${folder}:/etc/nexgile-agents:ro`, IMAGE, 'office', 'serve')
    if (status !== 0) throw new Error(stderr)
    for (const end = Date.now() + 30_000; !docker('logs', name).stdout.includes('listening'); await Bun.sleep(200)) {
      if (Date.now() > end) throw new Error(`The service did not start: ${docker('logs', name).stderr}`)
    }
  }, 60_000)

  afterAll(() => {
    docker('rm', '-f', '-v', name)
    rmSync(folder, { recursive: true, force: true })
  })

  test('reads every old format, without a network and without a right', () => {
    expect(beside('office', 'state').stdout).toContain('opens 0 of at most 2 files')
    const says = { terms: /Refunds within 30 days of the purchase\.[^]*Rücksendungen nach Zürich sind frei\./, rates: /France[^]*200[^]*400/, roadmap: /\S/ }
    for (const file of ['terms.doc', 'terms.odt', 'terms.rtf', 'rates.xls', 'rates.ods', 'roadmap.ppt', 'roadmap.odp']) {
      const { status, stdout, stderr } = beside('office', 'try', `/etc/nexgile-agents/${file}`)
      expect([file, status, stderr.includes('cannot')]).toEqual([file, 0, false])
      expect(stdout).toMatch(says[file.split('.')[0] as keyof typeof says])
    }
  }, 120_000)

  test('a macro does not run, a broken file is said to be one, and nothing of a file is left behind', () => {
    expect(beside('office', 'try', '/etc/nexgile-agents/macro.odt')).toMatchObject({ status: 0, stdout: expect.stringContaining('The text beside the macro.') })
    expect(beside('office', 'try', '/etc/nexgile-agents/broken.doc')).toMatchObject({ status: 1, stdout: '' })
    expect(docker('exec', name, 'sh', '-c', 'find /tmp -mindepth 1 -name "*macro*" -o -mindepth 1 -name "nexgile-*" -type f').stdout).toBe('')
    expect(docker('diff', name).stdout.trim()).toBe('')
  }, 60_000)

  test('prints a letter with the letters of Word and of every script, and each font is in the PDF', () => {
    expect(beside('office', 'print', '/etc/nexgile-agents/letter.docx', '/tmp/letter.pdf')).toMatchObject({ status: 0, stderr: '' })
    const pdf = Buffer.from(docker('exec', name, 'base64', '/tmp/letter.pdf').stdout, 'base64').toString('latin1')
    docker('exec', name, 'rm', '/tmp/letter.pdf')
    const fonts = new Set([...pdf.matchAll(/\/BaseFont\/[A-Z]{6}\+([A-Za-z0-9]+)/g)].map(([, one]) => one!))
    // the ones for Calibri, Cambria, Arial and Times New Roman are as wide as those, so lines and pages end where they end in Word
    for (const wanted of ['Carlito', 'Caladea', 'LiberationSans', 'LiberationSerif', 'NotoS', 'CJK', 'Arabic', 'Devanagari', 'Thai']) expect([wanted, [...fonts].some((one) => one.includes(wanted)), [...fonts]]).toEqual([wanted, true, [...fonts]])
    expect([...pdf.matchAll(/\/Type\/FontDescriptor/g)].length).toBe([...pdf.matchAll(/\/FontFile[23]? /g)].length)
  }, 60_000)

  test('takes files with its key only, and holds no right', () => {
    expect(beside('office', 'state', '--settings', '/etc/nexgile-agents/other.yaml')).toMatchObject({ status: 1, stderr: expect.stringContaining('key') })
    const status = docker('exec', name, 'cat', '/proc/1/status').stdout
    expect([/^Uid:\s+(\d+)/m.exec(status)![1], /^CapEff:\s+(\w+)/m.exec(status)![1], /^NoNewPrivs:\s+(\d)/m.exec(status)![1]]).toEqual([user, '0000000000000000', '1'])
  }, 60_000)

  test('no dead program stays behind: LibreOffice starts others and ends before they do', async () => {
    const dead = () => docker('exec', name, 'sh', '-c', 'grep -l "^State:.Z" /proc/[0-9]*/status 2>/dev/null | wc -l').stdout.trim()
    expect(docker('logs', name).stdout.split('file_opened').length).toBeGreaterThan(8)
    for (const end = Date.now() + 10_000; dead() !== '0' && Date.now() < end; ) await Bun.sleep(300)
    expect(dead()).toBe('0')
  }, 60_000)

  test('ends when it is told to, and its log has neither its key nor a word of a file', () => {
    const began = Date.now()
    expect(docker('stop', '-t', '15', name).status).toBe(0)
    expect(Date.now() - began).toBeLessThan(10_000)
    expect(docker('inspect', name, '--format', '{{.State.ExitCode}}').stdout.trim()).toBe('0')
    const { stdout, stderr } = docker('logs', name)
    expect(stdout).toContain('file_opened')
    for (const word of [key, 'Refunds', 'France', 'terms', 'macro']) expect(stdout + stderr).not.toContain(word)
  }, 60_000)
})
