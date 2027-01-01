/**
 * `bun run company:dev` on a machine that has nothing of it yet (PRV-1, #2476): no folder, no Docker that answers. It gets a
 * folder and ports of its own, so that a Lumina Lamps that already runs here is left alone. The Docker of this test only says
 * what the test wants to hear, so nothing is asked of a real one.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')
let folder = ''
let env: Record<string, string | undefined> = {}

/** Ports that are free at this moment, all held at the same time so that none comes twice. */
async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise<ReturnType<typeof createServer>>((done, failed) => { const one = createServer().once('error', failed).listen(0, '127.0.0.1', () => done(one)) })))
  const ports = servers.map((one) => (one.address() as { port: number }).port)
  await Promise.all(servers.map((one) => new Promise((done) => one.close(done))))
  return ports
}
async function company(more: Record<string, string>, ...args: string[]): Promise<{ code: number; out: string }> {
  const child = Bun.spawn([process.execPath, '--no-env-file', join(ROOT, 'scripts/company-dev.ts'), ...args], { cwd: ROOT, env: { ...env, ...more }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code: await child.exited, out: `${out}${err}` }
}

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'lumina-first-'))
  chmodSync(folder, 0o755) // PostgreSQL does not run as root, and its own user has to reach it
  mkdirSync(join(folder, 'bin'))
  const docker = join(folder, 'bin', 'docker')
  writeFileSync(docker, '#!/bin/sh\nif [ "$1" = info ] && [ -n "$SAYS" ]; then echo "$SAYS"; exit 0; fi\necho "This Docker does not answer: $*" >&2\nexit 1\n')
  chmodSync(docker, 0o755)
  const [pg, erp, support, warehouse, salesforce] = await freePorts(5)
  env = {
    ...process.env, PATH: `${join(folder, 'bin')}${delimiter}${process.env.PATH ?? ''}`, NEXGILE_DEV_COMPANY_DIR: join(folder, 'data'), NEXGILE_DEV_COMPANY_PG_DIR: join(folder, 'rows'),
    NEXGILE_DEV_COMPANY_PG_PORT: String(pg), NEXGILE_DEV_COMPANY_ERP_PORT: String(erp), NEXGILE_DEV_COMPANY_SUPPORT_PORT: String(support),
    NEXGILE_DEV_COMPANY_WAREHOUSE_PORT: String(warehouse), NEXGILE_DEV_COMPANY_SALESFORCE_PORT: String(salesforce),
  }
})
afterAll(async () => {
  await company({}, 'reset', '--yes')
  rmSync(folder, { recursive: true, force: true })
})

// The Docker of this test is a shell script, which Windows does not start.
describe.skipIf(process.platform === 'win32')('a machine that has nothing of Lumina Lamps yet', () => {
  test('one command starts all five systems without Docker, says what lies elsewhere, and every known answer is right', async () => {
    const first = await company({}, '--size=small', '--number=11')
    expect(first.out).toContain('60,000 orders, number 11')
    expect(first.out).toContain('ERP (SQL Server) lies in the PostgreSQL, with the same tables and rows, because Docker does not answer here')
    expect(first.out).toContain('Support (MySQL) lies in the PostgreSQL, with the same tables and rows, because Docker does not answer here')
    expect(first.code).toBe(0)

    expect(existsSync(join(folder, 'rows', 'PG_VERSION'))).toBe(true)

    const second = await company({}, '--size=small', '--number=11')
    expect(second.out).not.toContain(': made in')
    expect(second.code).toBe(0)

    const status = await company({}, 'status')
    expect(status.out.match(/: answers\./g)).toHaveLength(5)
    expect(status.code).toBe(0)
    const checked = await company({}, 'check')
    expect(checked.out).toContain(', 0 answers that differ.')
    expect(checked.code).toBe(0)
  }, 180_000)

  test('a PostgreSQL that somebody else made is neither started nor deleted', async () => {
    const theirs = join(folder, 'theirs')
    mkdirSync(theirs)
    writeFileSync(join(theirs, 'PG_VERSION'), '16\n')
    writeFileSync(join(theirs, 'postgresql.conf'), '# ours\n')
    for (const args of [['--size=small'], ['reset', '--yes']]) {
      const refused = await company({ NEXGILE_DEV_COMPANY_PG_DIR: theirs }, ...args)
      expect(refused.out).toContain('holds a PostgreSQL that this command did not make')
      expect(refused.code).toBe(2)
    }
    expect(readdirSync(theirs).sort()).toEqual(['PG_VERSION', 'postgresql.conf'])
  })

  test.each([
    ['x86_64', null], ['amd64', null], ['aarch64', 'there is no SQL Server for processors of the kind arm64'], ['arm64', 'there is no SQL Server for processors of the kind arm64'],
  ])('a processor of the kind %s: the MySQL has its container, and the ERP is said to lie elsewhere only where SQL Server does not run', async (SAYS, why) => {
    const script = `console.log(JSON.stringify(await (await import(${JSON.stringify(join(ROOT, 'infra/dev/company/containers.ts'))})).whyNoDocker()))`
    const child = Bun.spawn([process.execPath, '--no-env-file', '-e', script], { env: { ...env, SAYS }, stdout: 'pipe' })
    expect(JSON.parse(await new Response(child.stdout).text())).toEqual({ erp: why, support: null })
  })
})
