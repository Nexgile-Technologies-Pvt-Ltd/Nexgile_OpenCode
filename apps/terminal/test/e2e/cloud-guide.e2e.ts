/** The examples of docs/terminal/cloud.md, word for word: what stands there is copied into build servers, so each one must work as it stands. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MadeUpThreads } from '../support/cloud-threads'
import { startMadeUpCloud, type MadeUpCloud } from '../support/cloud'
import { THREAD_ID } from '../support/repos'
import { endWorlds, PROGRAM, World } from './world'

setDefaultTimeout(120_000)
let cloud: MadeUpCloud | null = null
afterEach(async () => { await endWorlds(); await cloud?.close(); cloud = null })

const GUIDE = readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'docs', 'terminal', 'cloud.md'), 'utf8')
const blocks = (language: string): string[] => [...GUIDE.matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, 'gm'))].map((one) => one[1]!)
const REPORT = 'The build works again.'
const PAGE = 'https://git.test/acme/shop/pull/7'

/** A computer on which the line that installs the program works: it puts this program there. */
async function computer(): Promise<{ world: World; threads: MadeUpThreads; run: (script: string, env?: Record<string, string>) => Promise<{ code: number; out: string; err: string }> }> {
  const at = cloud = startMadeUpCloud()
  const threads = at.threads = new MadeUpThreads()
  threads.places[0]!.remotes = /acme\/shop|host\.git/
  threads.onStart = ({ id }) => threads.change(id, { state: 'finished', report: REPORT, pullRequest: { url: PAGE, number: 7, state: 'open', checks: 'none' } })
  const world = await World.make({ hasModel: false, files: { 'src/export.ts': 'one\ntwo\n', 'build.log': 'error: one test failed\n', '.gitignore': 'build.log\n' } })
  world.shell('git init -q --bare ../host.git && git config url."$(cd ../host.git && pwd)".insteadOf https://git.test/acme/shop.git && git remote add origin https://git.test/acme/shop.git && git push -q -u origin main')
  symlinkSync(world.folder, join(world.home, 'shop-demo'))
  const bin = join(world.home, 'bin')
  mkdirSync(bin)
  const own = join(bin, 'nexgile-here')
  writeFileSync(own, `#!/bin/sh\nexec ${PROGRAM.map((word) => `'${word}'`).join(' ')} "$@"\n`)
  const install = `mkdir -p "$HOME/.local/bin" && cp '${own}' "$HOME/.local/bin/nexgile"`
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\n[ "$*" = "-fsSL https://code.nexgile.com/install-terminal.sh" ] || exit 9\ncat <<'X'\n${install}\nX\n`)
  for (const name of ['nexgile-here', 'curl']) chmodSync(join(bin, name), 0o755)
  return {
    world, threads,
    run: async (script, env = {}) => {
      const given = { PATH: `${bin}:${world.home}/.local/bin:${process.env.PATH ?? ''}`, HOME: world.home, TMPDIR: process.env.TMPDIR ?? '/tmp', GIT_PAGER: 'cat', ...env }
      const child = Bun.spawn(['bash', '-e', '-o', 'pipefail', '-c', script], { cwd: world.folder, env: { ...given, NEXGILE_API: at.url, NEXGILE_TOKEN: 'ngp_made-up' }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      return { code, out, err }
    },
  }
}

describe('the guide', () => {
  it('every command for a person', async () => {
    const { world, threads, run } = await computer()
    threads.add({ id: THREAD_ID, state: 'needs_you', question: { needs: 'question', text: 'Old ones too?', choices: [] } })
    await run('curl -fsSL https://code.nexgile.com/install-terminal.sh | sh')
    const lines = blocks('sh').flatMap((block) => block.trim().split('\n')).filter((line) => !line.startsWith('nexgile login'))
    expect(lines.length).toBeGreaterThan(9)
    const ran: string[] = []
    for (const line of lines) {
      if (line.startsWith('nexgile cloud watch')) threads.change(THREAD_ID, { state: 'finished', question: null })
      // The change is in the workspace, and here it is the same as the folder has
      if (/cloud (diff|apply)/.test(line)) threads.of(THREAD_ID).patch = { baseCommit: world.git('rev-parse HEAD').trim(), patch: null }
      const { code, err } = await run(line)
      expect([line, code, code === 0 ? '' : err]).toEqual([line, 0, ''])
      ran.push(line)
    }
    expect(ran.filter((line) => line.includes('cloud run'))).toHaveLength(4)
    expect(threads.asks('threads.start').map(({ body }) => body)).toEqual([
      expect.objectContaining({ task: 'Export in the time zone of the shop', baseBranch: 'main' }),
      expect.objectContaining({ task: 'Find out why the basket is slow', baseBranch: 'main' }),
      expect.objectContaining({ task: 'Update the licences', baseBranch: 'release', openPullRequest: true }),
      expect.objectContaining({ task: 'Write the notes for this version', context: [{ title: 'What came through the pipe', text: expect.stringContaining('Begin') }] }),
    ])
  })

  it('every command with words that stand in a sentence of the guide exists', async () => {
    const { run } = await computer()
    await run('curl -fsSL https://code.nexgile.com/install-terminal.sh | sh')
    const { out } = await run('nexgile cloud --help')
    const flags = [...new Set([...GUIDE.matchAll(/`(--[a-z][a-z-]+)/g)].map((one) => one[1]!))].filter((flag) => !['--ours', '--theirs'].includes(flag))
    expect(flags.length).toBeGreaterThan(15)
    expect(flags.filter((flag) => !out.includes(flag))).toEqual([])
  })

  const GITHUB = { GITHUB_REPOSITORY: 'acme/shop', GITHUB_RUN_ID: '77' }
  const GITLAB = { CI_PROJECT_PATH: 'acme/shop', CI_COMMIT_BRANCH: 'feature/x', CI_PIPELINE_ID: '88' }
  const scripts = (): Array<[string, string, Record<string, string>, Record<string, unknown>, string]> => {
    const [github, gitlab] = blocks('yaml').map((one) => Bun.YAML.parse(one)) as [{ jobs: { repair: { steps: Array<{ run: string; env?: Record<string, string> }> } } }, { repair: { before_script: string[]; script: string[] } }]
    const jenkins = /sh '''\n([\s\S]*?)\n\s*'''/.exec(blocks('groovy')[0]!)![1]!
    // A variable in single quotes of a shell would not be read, and a token in a command line would be seen
    expect(GUIDE).not.toMatch(/ngp_|\$NEXGILE_TOKEN/)
    return [
      ['GitHub Actions', github.jobs.repair.steps.map((step) => step.run).join('\n'), GITHUB, { repository: expect.any(String), task: 'The nightly build fails. Find out why and repair it.', budgetUsd: 5, openPullRequest: true }, 'nightly-77'],
      ['GitLab CI', [...gitlab.repair.before_script.filter((line) => !line.startsWith('apt-get')), ...gitlab.repair.script].join('\n'), GITLAB, { repository: expect.any(String), task: 'The pipeline of feature/x fails. Find out why and repair it.', baseBranch: 'feature/x', budgetUsd: 5, openPullRequest: true }, 'pipeline-88'],
      // Groovy reads the backslash at the end of a line as the shell does: the two are one line
      ['Jenkins', jenkins.replaceAll('\\\n', ' '), { BUILD_TAG: 'jenkins-shop-9' }, { repository: expect.any(String), task: 'This build fails. Find out why and repair it.', context: [{ title: 'build.log', text: 'error: one test failed\n' }], budgetUsd: 5, openPullRequest: true }, 'jenkins-shop-9'],
    ]
  }

  it.each(scripts())('%s: starts the thread, waits, prints the result, and is red when the thread fails', async (_, script, env, body, key) => {
    const { threads, run } = await computer()
    const done = await run(script, env)
    expect([done.code, done.out]).toEqual([0, `${REPORT}\n${PAGE}\n`])
    expect(threads.asks('threads.start')).toEqual([expect.objectContaining({ body, key })])
    // The job is started once more by hand: the same thread
    expect((await run(script, env)).code).toBe(0)
    expect(threads.threads).toHaveLength(1)
    threads.change(threads.threads[0]!.thread.id, { state: 'failed', error: { code: 'thread_failed', message: 'It does not know how.' }, pullRequest: null })
    const red = await run(script, env)
    expect([red.code, red.err]).toEqual([1, expect.stringContaining('✗ failed: It does not know how.')])
  })
})
