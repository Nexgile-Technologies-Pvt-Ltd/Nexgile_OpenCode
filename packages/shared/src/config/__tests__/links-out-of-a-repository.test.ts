/**
 * Files of a repository that the app reads itself into what an agent is told, without a tool call that somebody could be asked about. Each of them can be a
 * link, and whoever wrote the repository, or a command of the agent in the cloud, chooses where it leads: to a key in the home folder, to a file of the runner.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadCustomAgents } from '../../custom-agents/storage.ts'
import { parseCustomAgentFile } from '../../custom-agents/parse.ts'
import { loadForeignModesFiles, loadModeAgentsDir, readModeRules } from '../../modes/mode-sources.ts'
import { discoverCommandFiles } from '../../slash-commands/commands.ts'
import { buildSteeringContext } from '../../steering/inclusion.ts'
import { readInside } from '../../utils/read-inside.ts'
import { placeOutsideProject } from '../project-boundary.ts'

let root: string
let repo: string
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'links-out-')))
  repo = join(root, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
})
afterEach(() => {
  delete process.env.NEXGILE_SANDBOX_REQUIRED
  rmSync(root, { recursive: true, force: true })
})
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const link = (path: string, to: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  symlinkSync(to, join(root, path))
}

/** What the app reads of the repository, as one text. */
const READERS: Record<string, { file: string; text: string; read: () => unknown }> = {
  'the instructions of the folder': { file: 'AGENTS.md', text: 'WORDS', read: () => buildSteeringContext({ projectRoot: repo, message: 'x', projectTrusted: true, globalDir: join(root, 'no'), globalAgentsMdPath: join(root, 'no.md') }).text },
  'a steering file': { file: '.nexgile/steering/a.md', text: 'WORDS', read: () => buildSteeringContext({ projectRoot: repo, message: 'x', projectTrusted: true, globalDir: join(root, 'no'), globalAgentsMdPath: join(root, 'no.md') }).text },
  'an agent, in the list of agents': { file: '.nexgile/agents/a.md', text: '---\ndescription: a\n---\nWORDS', read: () => loadCustomAgents({ projectRoot: repo, userAgentsDir: join(root, 'no'), trusted: true }) },
  'an agent, in the list of modes': { file: '.nexgile/agents/a.md', text: '---\ndescription: a\n---\nWORDS', read: () => loadModeAgentsDir(join(repo, '.nexgile/agents'), repo) },
  'modes of another tool': { file: '.roomodes', text: 'customModes:\n  - slug: a\n    name: A\n    roleDefinition: WORDS\n    groups: [read]\n', read: () => loadForeignModesFiles(repo) },
}

describe('a file of a repository that the app reads by itself', () => {
  for (const [name, { file, text, read }] of Object.entries(READERS)) {
    it(`${name}: is read, also through a link inside the repository, and not through one that leads out`, () => {
      put(`repo/${file}`, text)
      expect(JSON.stringify(read())).toContain('WORDS')
      rmSync(join(repo, file))
      put('repo/elsewhere.txt', `${text} `)
      link(`repo/${file}`, join(repo, 'elsewhere.txt'))
      expect(JSON.stringify(read())).toContain('WORDS')
      rmSync(join(repo, file))
      put('secret', `${text}  `)
      link(`repo/${file}`, join(root, 'secret'))
      expect(JSON.stringify(read()) ?? '').not.toContain('WORDS')
    })
  }

  it('the rules of a mode: the folder of rules is no link out either', () => {
    put('repo/.nexgile/rules/a.md', 'WORDS')
    const read = () => readModeRules('chat', { projectRoot: repo, configDir: join(root, 'config'), projectTrusted: true })
    expect(read()).toContain('WORDS')
    rmSync(join(repo, '.nexgile/rules'), { recursive: true })
    put('hidden/a.md', 'WORDS')
    link('repo/.nexgile/rules', join(root, 'hidden'))
    expect(read()).toBe('')
    link('config/rules', join(root, 'hidden')) // the person's own folder may be one
    expect(read()).toContain('WORDS')
  })

  it('the file that an agent of the repository names as its prompt; the person\'s own agent may name any', () => {
    put('repo/.nexgile/agents/prompts/a.md', 'WORDS')
    put('secret', 'SECRET')
    const prompt = (target: string, scope: 'workspace' | 'user') => {
      const result = parseCustomAgentFile(JSON.stringify({ description: 'a', prompt: `file://${target}` }), join(repo, '.nexgile/agents/a.json'), scope)
      return result.ok ? result.agent.prompt : result.errors.join()
    }
    expect(prompt('prompts/a.md', 'workspace')).toBe('WORDS')
    expect(prompt(join(root, 'secret'), 'workspace')).toContain('outside the project')
    expect(prompt('../../../secret', 'workspace')).toContain('outside the project')
    expect(prompt(join(root, 'secret'), 'user')).toBe('SECRET')
  })

  it('a command: in the cloud, where the agent could make the link, and not on a person\'s own computer', () => {
    put('secret.md', 'WORDS')
    link('repo/.nexgile/commands/a.md', join(root, 'secret.md'))
    const read = () => JSON.stringify(discoverCommandFiles({ projectRoot: repo, projectTrusted: true, globalDir: join(root, 'no') }))
    expect(read()).toContain('WORDS')
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    put('repo/.nexgile/commands/b.md', 'OTHER')
    rmSync(join(repo, '.nexgile/commands/a.md'))
    put('secret.md', 'WORDS again')
    link('repo/.nexgile/commands/a.md', join(root, 'secret.md'))
    expect(read()).not.toContain('WORDS')
    expect(read()).toContain('OTHER')
  })
})

describe('readInside', () => {
  it('judges the open file, and reads at most what it may', () => {
    put('repo/a.txt', 'äbc')
    const isOutside = placeOutsideProject(repo)
    expect(readInside(join(repo, 'a.txt'), isOutside, 100)).toBe('äbc')
    expect(readInside(join(repo, 'a.txt'), isOutside, 3)).toBe('äb')
    for (const path of ['gone.txt', '.git', '../repo']) expect(readInside(join(repo, path), isOutside, 100)).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('a pipe and a device do not hold it', () => {
    execFileSync('mkfifo', [join(repo, 'pipe')])
    expect(readInside(join(repo, 'pipe'), () => false, 100)).toBeNull()
    expect(readInside('/dev/zero', () => false, 100)).toBeNull()
  })
})
