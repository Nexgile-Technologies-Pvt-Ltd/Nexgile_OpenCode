import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { findProblems, type TidyNote } from '@nexgile/shared/memory/tidy'
import { lookAtRepository } from '../repository'

const base = mkdtempSync(join(tmpdir(), 'tidy-repo-'))
const repo = join(base, 'shop')
const beside = join(base, 'memory')
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: '2026-08-14T10:00:00Z', GIT_AUTHOR_DATE: '2026-08-14T10:00:00Z' } }).toString()
const put = (name: string, text: string, root = repo) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text) }
const commit = () => { git('add', '-A'); git('-c', 'user.name=Mia', '-c', 'user.email=mia@acme.test', 'commit', '-qm', 'x') }
const note = (text: string): TidyNote => ({ id: text, text })
const missing = async (...texts: string[]) => Object.fromEntries((await lookAtRepository(repo, beside, texts.map(note))).missing)

beforeAll(() => {
  mkdirSync(repo, { recursive: true })
  mkdirSync(beside, { recursive: true })
  git('init', '-q')
  put('package.json', JSON.stringify({ scripts: { build: 'x', test: 'x' }, devDependencies: { vitest: '1', eslint: '9' } }))
  put('packages/api/package.json', JSON.stringify({ scripts: { 'db:up': 'x' }, dependencies: { hono: '4' } }))
  put('packages/api/src/start.ts', '')
  put('scripts/seed.sh', '')
  put('Größe/übersicht.md', '')
  put('Makefile', '.PHONY: up\nup: down\n\techo\ndown:\n\techo\nNAME := x\n')
  put('.gitignore', 'secret.json\n')
  put('bun.lock', '')
  put('.env.example', 'CART_LIMIT=5\nMAIL_HOST=mail.example.test\n')
  commit()
  put('.env.example', 'MAIL_HOST=mail.example.test\nCART_LIMIT_MAX=9\n')
  git('rm', '-q', 'scripts/seed.sh')
  commit()
  put('drafts/plan.md', 'not committed')
  put('deploy.md', '', beside)
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('what is there', () => {
  it('a file that was deleted is missing, with its day; one that is there, that is not committed yet or that never was is not', async () => {
    expect(await missing('Fill it with `scripts/seed.sh`.', 'It starts in `packages/api/src/start.ts`.', 'See src/start.ts and `start.ts`', 'The plan is `drafts/plan.md`', 'Put it into `config/later.json`', '`secret.json`', 'Siehe `Größe/übersicht.md`'))
      .toEqual({ 'scripts/seed.sh': { at: '2026-08-14' } })
  })

  it('a script counts from every package, a program of a package is no script, and a target from the Makefile', async () => {
    expect(await missing('`bun run build`, then `npm run db:up`', '`bun run eslint .`', '`npm run seed`', '`make up`', '`make clean`', 'npm test', 'make sure that it works'))
      .toEqual({ 'npm run seed': {}, 'make clean': {} })
  })

  it('a setting that the repository had and has no more is missing; one that it never named is not', async () => {
    expect(await missing('Set `CART_LIMIT=5` in the `.env` file.', 'MAIL_HOST is the mail server.', 'The deploy needs `${{ secrets.DEPLOY_TOKEN }}` and `process.env.CART_LIMIT_MAX`.')).toEqual({ CART_LIMIT: { at: '2026-08-14' } })
    expect(await missing('MAIL_HOST is the mail server.')).toEqual({})
    expect(await missing('NO_SUCH_THING is set by the host.')).toEqual({})
  })

  it('a link of an index leads to a file beside the notes, or in the repository', async () => {
    const index = note('- [Deploy](deploy.md)\n- [Seed](seed.md) how the database is filled\n- [Start](packages/api/src/start.ts)\n- [Web](https://example.test/x.md)')
    const looked = await lookAtRepository(repo, beside, [index])
    expect(Object.fromEntries(looked.missing)).toEqual({ 'seed.md': {} })
    expect(findProblems({ notes: [index], now: Date.now(), usedSince: Date.now(), repository: looked })).toMatchObject([
      { kind: 'dead_line', evidence: { what: 'link', name: 'seed.md' }, text: '- [Deploy](deploy.md)\n- [Start](packages/api/src/start.ts)\n- [Web](https://example.test/x.md)' },
    ])
  })

  it('names the packages and the lock files, and says of two notes which one the repository agrees with', async () => {
    const notes = [note('We test with Jest.'), note('We test with Vitest.')]
    const looked = await lookAtRepository(repo, beside, notes)
    expect(findProblems({ notes, now: Date.now(), usedSince: Date.now(), repository: looked })).toMatchObject([
      { kind: 'contradiction', differ: ['Jest', 'Vitest'], evidence: { kind: 'packages', file: 'package.json', has: ['Vitest'], lacks: ['Jest'] } },
    ])
    expect([...looked.files]).toEqual(['bun.lock'])
  })

  it('no address, no place outside of the repository and no pattern is looked up', async () => {
    expect(await missing('`/etc/none.conf`, `~/x/none.sh`, `../none/none.ts`, `a/../../none.ts`, `src/*.ts`, https://example.test/none.ts, `$HOME/none.sh`, `--output=none.json`')).toEqual({})
  })

  it('without a folder, or in one that is no repository, only links are looked up', async () => {
    const notes = [note('`scripts/seed.sh` and `npm run seed`'), note('- [Gone](gone.md) x')]
    for (const folder of [undefined, beside, join(base, 'nothing')]) {
      const looked = await lookAtRepository(folder, beside, notes)
      expect(looked.isRepository).toBe(false)
      expect(Object.fromEntries(looked.missing)).toEqual({ 'gone.md': {} })
    }
  })

  it('a package.json that cannot be read, or a Makefile that takes others in, says nothing of commands', async () => {
    put('package.json', '{ "scripts": ')
    put('Makefile', 'include more.mk\nup:\n')
    expect(await missing('`npm run seed`', '`make clean`')).toEqual({})
  })
})
