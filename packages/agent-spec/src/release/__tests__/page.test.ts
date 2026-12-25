/** The page docs/agents/release.md: its commands work on a real release, and it names every reason. */
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { digestPackage, REFUSALS, StatementSchema, STATEMENT_TYPE } from '../index.ts'
import { release, small, testKey } from './helpers.ts'

const page = readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/release.md'), 'utf8')
const commands = /<!-- commands -->\s*```sh\n([\s\S]*?)```/.exec(page)![1]!

const missing = process.platform === 'linux' ? ['jq', 'openssl', 'tar', 'sha256sum'].filter((name) => spawnSync(name, ['--version']).error && spawnSync(name, ['version']).error) : ['Linux']

test.skipIf(missing.length > 0)(`the commands of the page check a release without this program (needs jq, openssl and Linux${missing.length > 0 ? `, missing: ${missing.join(', ')}` : ''})`, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-release-page-'))
  try {
    writeFileSync(join(folder, 'release.tar.gz'), await release())
    writeFileSync(join(folder, 'public.pem'), testKey().public_key)
    const run = () => spawnSync('sh', ['-ec', commands], { cwd: folder, encoding: 'utf8' })
    const good = run()
    const digest = await digestPackage(small())
    expect({ status: good.status, error: good.stderr }).toEqual({ status: 0, error: '' })
    expect(good.stdout.split('\n')[0]).toBe(`${digest.ok && digest.digest}  -`)
    expect(good.stdout).toContain(`"digest": "${digest.ok && digest.digest}"`)
    expect(good.stdout).toContain('Signature Verified Successfully')

    rmSync(join(folder, 'release'), { recursive: true })
    writeFileSync(join(folder, 'public.pem'), testKey(1).public_key)
    expect(run().status).toBe(1)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('the page names every reason, every field and the kind of the statement', () => {
  for (const word of REFUSALS) expect(page).toContain(`| \`${word}\` |`)
  for (const field of Object.keys(StatementSchema.shape)) expect(page).toContain(`\`${field}\``)
  expect(page).toContain(`DSSEv1 ${STATEMENT_TYPE.length} ${STATEMENT_TYPE} `)
})
