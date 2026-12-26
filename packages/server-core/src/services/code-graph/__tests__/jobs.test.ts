/** The batch jobs of one repository, as platform-api gets them (DBR-6). */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GraphManifest, JobsOfCode } from '@nexgile/code-graph'
import type { CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { answerCodeJobs } from '../jobs.ts'

const manifest = { engineId: 'e', root: '/r', commit: 'c1', file: 'graph-1.db', bytes: 1, files: 2, symbols: 9, links: 9, builtAt: 1_000, checkedAt: 2_000 } satisfies GraphManifest
const PROGRAMS: JobsOfCode['jobs'][number]['programs'] = [
  { name: 'PAYCALC', file: null, line: 2 },
  { name: 'FMT84', file: 'asm/fmt84.asm', line: 3, listed: false },
  { name: 'OLDFMT', file: 'private/oldfmt.asm', line: 4, listed: false },
]
const FOUND = {
  jobs: [{ name: 'PAYCALC', file: 'jobs/PAYCALC.jcl', line: 1, reads: [{ file: 'PROD.PAY.TIMES', line: 3 }], writes: [], programs: PROGRAMS }],
  found: [
    { name: 'load.sh', file: 'scripts/load.sh', line: 1, listed: true },
    { name: 'nightly.ksh', file: 'scripts/nightly.ksh', line: 1, listed: false },
    { name: 'old.ksh', file: 'private/old.ksh', line: 1, listed: false },
    { name: '.env', file: '.env', line: 1, listed: false },
    // two that fit, of which the agent may not see the first
    { name: 'backup.ksh', file: 'private/backup.ksh', line: 1, listed: false, also: ['scripts/backup.ksh', 's3/backup.ksh'] },
  ],
  cut: false,
} satisfies JobsOfCode

let folder = ''
beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'code-jobs-')))
  mkdirSync(join(folder, 'acme/batch/private'), { recursive: true })
  writeFileSync(join(folder, 'acme/batch/.nexgileignore'), 'private/\n')
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

it('asks for the names with the hidden files left out, and leaves out scripts and sources of programs that the agent may not see', async () => {
  const asked: Array<{ tool: string; args: Record<string, unknown> }> = []
  const ask = async (reply: CodeGraphReply | null) => {
    const access = {
      graphs: {
        status: () => ({ manifest }),
        files: async () => ['jobs/PAYCALC.jcl', 'private/OLD.jcl'],
        ask: async (_root: unknown, _from: string, tool: string, args: Record<string, unknown>) => {
          asked.push({ tool, args })
          return reply ?? { state: 'answered', text: JSON.stringify({ ...FOUND, more: 'of nothing' }), manifest, updating: false }
        },
      } as unknown as CodeGraphs,
      locate: () => ({ root: { path: '/index/batch', commit: 'c1' }, view: join(folder, 'acme/batch') }),
    } as CodeGraphAccess
    return await answerCodeJobs(access, { request: { repository: 'acme/batch', names: ['PAYCALC', 'load.sh'] }, folder, workspaceRootPath: folder })
  }
  expect(await ask(null)).toEqual({
    state: 'answered',
    graph: { commit: 'c1', builtAt: 1_000, files: 2, newer: false },
    jobs: [{ ...FOUND.jobs[0]!, programs: [PROGRAMS[0]!, { name: 'FMT84', file: 'asm/fmt84.asm', line: 3 }] }],
    found: [{ name: 'load.sh', file: 'scripts/load.sh', line: 1 }, { name: 'nightly.ksh', file: 'scripts/nightly.ksh', line: 1 }, { name: 'backup.ksh', file: 'scripts/backup.ksh', line: 1, also: ['s3/backup.ksh'] }],
    cut: false,
  })
  expect(asked).toEqual([{ tool: 'jobs', args: { names: ['PAYCALC', 'load.sh'], hidden: [1] } }])
  expect(await ask({ state: 'failed', code: 'too_large' })).toEqual({ state: 'failed', code: 'too_large' })
  expect(await ask({ state: 'error', code: 'timeout' })).toEqual({ state: 'error', code: 'timeout' })
})
