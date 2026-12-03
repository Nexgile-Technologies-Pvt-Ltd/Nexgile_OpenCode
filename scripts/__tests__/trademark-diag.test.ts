/**
 * Branch-only diagnostic (DSK-06, never on main): Bun 1.3.10 on Windows crashed (segfault at a page start) as
 * trademark-wording.test.ts began, in 4 runs out of 4 on trees whose `git ls-files` output for its folders grew from
 * ~75 KB to ~90 KB. Each step writes its name to stderr before it runs, so the last line before a crash names it.
 */
import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { SCANNED_PATHS } from '../trademark-wording'

const ROOT = join(import.meta.dir, '..', '..')
const say = (line: string) => writeSync(2, `[diag] ${line}\n`)

describe.skipIf(process.platform !== 'win32')('Windows crash diagnostic (DSK-06)', () => {
  it('spawnSync output of growing sizes', () => {
    for (const size of [60_000, 70_000, 75_000, 80_000, 82_000, 85_000, 88_000, 92_000, 100_000, 131_072, 200_000]) {
      for (const encoding of ['utf8', 'buffer'] as const) {
        say(`spawnSync ${size} ${encoding}: start`)
        const run = spawnSync(process.execPath, ['-e', `process.stdout.write('a'.repeat(${size}))`], { encoding: encoding === 'utf8' ? 'utf8' : 'buffer' })
        say(`spawnSync ${size} ${encoding}: got ${run.stdout.length} status ${run.status}`)
        expect(run.stdout.length).toBe(size)
      }
    }
  })

  it('git ls-files of the scanned folders, then each file as trademark-wording reads it', () => {
    say('git ls-files: start')
    const git = spawnSync('git', ['ls-files', '-z', '--', ...SCANNED_PATHS], { cwd: ROOT, encoding: 'utf8' })
    say(`git ls-files: status ${git.status}, ${git.stdout.length} chars`)
    const files = git.stdout.split('\0').filter(Boolean)
    say(`git ls-files: ${files.length} files`)
    for (const file of files) {
      const full = join(ROOT, file)
      say(`file ${file}: stat`)
      if (!existsSync(full) || statSync(full).size > 2 * 1024 * 1024) continue
      say(`file ${file}: read ${statSync(full).size}`)
      const content = readFileSync(full)
      say(`file ${file}: includes`)
      if (content.subarray(0, 8000).includes(0)) continue
      say(`file ${file}: toString`)
      const text = content.toString('utf8')
      say(`file ${file}: split+test`)
      text.split(/\r?\n/).forEach(line => /Craft Agents|craft-agents-oss/.test(line) && /based on|Fork/.test(line))
    }
    say('files: done')
  })
})
