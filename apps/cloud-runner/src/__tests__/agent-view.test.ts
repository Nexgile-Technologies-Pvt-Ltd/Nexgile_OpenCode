/** An agent's own program sees nothing of what the runner keeps for others, and changes none of the runner's files, whatever a command puts in the place of a file (#2305). */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, posix } from 'node:path'
import { changedSecretsFolder, getSandboxBackend, OTHER_COMMANDS, sessionGitName } from '@nexgile/shared/sandbox'
import { agentSearch, agentViewKey, searchesThroughAgentView, setAgentView, throughAgentView } from '@nexgile/shared/sandbox/agent-view'
import { chatPortsFolder } from '@nexgile/shared/sandbox/chat-ports'
import { stripDeniedCommandEnv } from '@nexgile/shared/sandbox/command-env'
import { AGENT_SEARCH, AGENT_VIEW, agentView } from '../agent-view.ts'
import { emptyFolder } from '../empty-folder.ts'
import { runnerHiddenPaths, type RunnerSandboxPaths } from '../sandbox-launcher.ts'

const backend = await getSandboxBackend()
const skip = process.platform !== 'linux' ? 'Linux only' : backend.kind !== 'bwrap' ? `no user namespaces here (${backend.reason ?? 'no backend'})` : null
if (skip) console.log(`agent-view.test: skipped, ${skip}`)

const root = realpathSync(mkdtempSync(join(tmpdir(), 'agent-view-')))
const at = (...path: string[]) => join(root, ...path)
const paths: RunnerSandboxPaths = {
  dataDir: at('data'), configDir: at('data', 'config'), homeDir: at('data', 'home'), workspaceRoot: at('data', 'workspace'),
  sessionGitDir: at('git'), sessionIdentityDir: at('cloud'), ownSecretsDir: at('own'), systemsFolder: at('systems'), dockerFolder: at('docker', 'shared'),
  chatsPortsFolder: at('ports'),
  tokenFiles: [at('token')],
}
const own = (folder: 'git' | 'cloud' | 'own', id: string) => at(folder, sessionGitName(id))
const changedOf = (chat: string) => changedSecretsFolder(at('own'), chat)
const portsOf = (chat: string) => chatPortsFolder(at('ports'), { chat })
const put = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text) }
const work = at('data', 'workspace', 'repo')

beforeAll(() => {
  for (const folder of ['git', 'cloud', 'own'] as const) for (const id of ['mine', 'somebody', OTHER_COMMANDS]) put(join(own(folder, id), 'note'), `of ${id} in ${folder}`)
  put(at('data', 'config', 'config.json'), 'settings')
  put(at('data', 'config', 'answer-key.json'), 'the key')
  put(at('data', 'config', 'browser', 'profile', 'cookies'), 'cookies')
  put(at('data', 'config', 'workspaces', 'w', 'note'), 'of the workspace')
  put(at('data', '.lease'), 'lease')
  put(at('data', '.nexgile-ssh', 'people', 'history'), 'history')
  put(at('data', 'home', '.claude', 'projects', 'answer'), 'an answer')
  put(at('systems', 'bridge.json'), 'bridge')
  put(at('docker', 'shared', 'engine'), 'engine')
  put(at('token'), 'the token')
  for (const chat of ['mine', 'somebody']) put(join(portsOf(chat), '4000'), `a server of ${chat}`)
  for (const chat of ['mine', 'somebody']) put(join(changedOf(chat), 'env.sh'), `changed for ${chat}`)
  put(join(work, 'file'), 'a file of the project')
  setAgentView(agentView(paths))
})
afterAll(() => {
  setAgentView(null)
  rmSync(root, { recursive: true, force: true })
})

const env = (more: Record<string, string> = {}): Record<string, string> => ({ PATH: process.env.PATH!, HOME: paths.homeDir, ...more })
/** What a shell prints that starts as the Claude program of the chat `mine` does. */
function shell(script: string, options: { cwd?: string; session?: string } = {}): { out: string; code: number | null } {
  const through = throughAgentView('/bin/sh', options.session ?? 'mine')!
  const ran = spawnSync(through.program, ['-c', script], { cwd: options.cwd ?? work, env: env(through.env), encoding: 'utf8' })
  return { out: `${ran.stdout}${ran.stderr}`.trim(), code: ran.status }
}
const readable = (files: string[]) => files.filter(file => shell(`cat '${file}'`).out === readFileSync(file, 'utf8'))

describe('what an agent\'s own program sees of the runner', () => {
  it('is everything that its commands see, and of the rest what it has to do with', () => {
    const { hidden, fixed } = agentView(paths)
    const left = runnerHiddenPaths(paths).filter(path => !hidden.includes(path))
    expect(left.sort()).toEqual(['/opt/nexgile/git-sandbox', '/run/nexgile', posix.join(paths.homeDir, '.claude'), posix.join(paths.homeDir, '.nexgile')].sort())
    expect(fixed).toEqual(['/run/nexgile', at('systems')])
  })

  it('is never more because nobody knows where the program is', () => {
    expect(() => throughAgentView(undefined, 'mine')).toThrow('was not found')
  })

  it('is nothing else where there is no runner', () => {
    setAgentView(null)
    try {
      expect(throughAgentView('/opt/claude', 'mine')).toBeNull()
      expect(throughAgentView(undefined, 'mine')).toBeNull()
      expect(searchesThroughAgentView('mine', '/usr/bin')).toEqual({})
      expect(agentSearch('rg')).toBeUndefined()
      expect(agentViewKey({ PATH: '/usr/bin' })).toBe('')
    } finally {
      setAgentView(agentView(paths))
    }
  })
})

describe.skipIf(!!skip)('a program that starts through agent-view', () => {
  it('reads what belongs to its chat and to the workspace, and nothing of somebody else', () => {
    const its = [
      join(own('git', 'mine'), 'note'), join(own('cloud', 'mine'), 'note'), join(own('own', 'mine'), 'note'), join(own('git', OTHER_COMMANDS), 'note'), join(changedOf('mine'), 'env.sh'), at('docker', 'shared', 'engine'), join(portsOf('mine'), '4000'), at('systems', 'bridge.json'),
      at('data', 'config', 'workspaces', 'w', 'note'), at('data', 'home', '.claude', 'projects', 'answer'), join(work, 'file'),
    ]
    const others = [join(portsOf('somebody'), '4000'), join(changedOf('somebody'), 'env.sh'), at('data', 'config', 'config.json'), join(own('git', 'somebody'), 'note'), join(own('cloud', 'somebody'), 'note'), join(own('own', 'somebody'), 'note'), at('data', 'config', 'browser', 'profile', 'cookies'), at('data', 'config', 'answer-key.json'), at('data', '.lease'), at('data', '.nexgile-ssh', 'people', 'history'), at('token')]
    expect(readable([...its, ...others])).toEqual(its)
  })

  it('sees the ports of its chat from the first server on, also when it was there before it', () => {
    expect(existsSync(portsOf('early'))).toBe(false)
    expect(agentView(paths).shown('early')).toContain(portsOf('early'))
  })

  it('finds nothing at the end of a link either, which a command may put in the place of a file at any moment', () => {
    symlinkSync(own('own', 'somebody'), join(work, 'link'))
    expect(shell('cat link/note; ls link/').out).not.toContain('of somebody')
    expect(shell('echo x > link/note; echo x > link/new').code).not.toBe(0)
    expect(readFileSync(join(own('own', 'somebody'), 'note'), 'utf8')).toBe('of somebody in own')
  })

  it('changes the files of the project, and none of the runner\'s', () => {
    const tries = [
      at('data', 'config', 'config.json'), at('data', 'config', 'new.json'), at('data', 'new'), at('systems', 'bridge.json'), at('systems', 'new'), at('own', 'new'),
      at('data', 'config', 'browser', 'new'), at('data', 'config', 'workspaces', 'w', 'new'), at('data', 'home', '.claude', 'new'), join(own('own', 'mine'), 'new'), join(work, 'file'),
    ]
    expect(tries.filter(file => shell(`echo changed > '${file}'`).code === 0)).toEqual(tries.slice(-4))
    expect(readFileSync(at('data', 'config', 'config.json'), 'utf8')).toBe('settings')
    for (const [file, text] of [[at('data', 'config', 'answer-key.json'), 'the key'], [at('data', '.lease'), 'lease'], [at('token'), 'the token']] as const) {
      shell(`echo changed > '${file}'`)
      expect(readFileSync(file, 'utf8')).toBe(text)
    }
    expect(shell(`mv '${at('data', 'config', 'workspaces')}' '${at('data', 'config', 'elsewhere')}'`).code).not.toBe(0)
  })

  it('is the process that was started, in its folder, with its variables and without a right to undo any of it', async () => {
    const through = throughAgentView('/bin/sh', 'mine')!
    const child = Bun.spawn([through.program, '-c', 'echo $$; pwd; env | grep -c NEXGILE_VIEW; grep -c "^Cap...:.*[1-9a-f]" /proc/self/status; umount "$0" 2>/dev/null || echo stays; echo "$ITS"', at('own')], { cwd: work, env: env({ ...through.env, ITS: 'a variable' }), stdout: 'pipe' })
    expect((await new Response(child.stdout).text()).trim().split('\n')).toEqual([String(child.pid), work, '0', '0', 'stays', 'a variable'])
  })

  it('reads nothing of the variables of a process beside it', async () => {
    const beside = Bun.spawn(['sleep', '30'], { env: env({ SECRET: 'of-somebody' }) })
    try {
      // it has none yet in the moment in which it starts
      const isThere = () => readFileSync(`/proc/${beside.pid}/environ`, 'utf8').includes('of-somebody')
      for (let n = 0; n < 200 && !isThere(); n++) await Bun.sleep(10)
      expect(isThere()).toBe(true)
      const { out, code } = shell(`cat /proc/${beside.pid}/environ`)
      expect(code).not.toBe(0)
      expect(out).not.toContain('of-somebody')
    } finally {
      beside.kill(9)
    }
  })

  it('starts the sandbox of a command inside, as the runner\'s user does', () => {
    const open = realpathSync(mkdtempSync(join(tmpdir(), 'agent-view-open-')))
    try {
      for (const folder of [open, join(open, 'work'), join(open, 'closed')]) { mkdirSync(folder, { recursive: true }); chmodSync(folder, 0o777) }
      writeFileSync(join(open, 'work', 'file'), 'a file of the project', { mode: 0o644 })
      writeFileSync(join(open, 'closed', 'file'), 'of somebody', { mode: 0o644 })
      // The image's runner is never root, and root cannot make a namespace in one that gave its rights away
      const asUser = process.getuid!() === 0 ? ['setpriv', '--reuid=65534', '--regid=65534', '--clear-groups'] : []
      const command = `cat closed/file; bwrap --ro-bind / / --bind '${open}/work' '${open}/work' --unshare-pid --unshare-net --proc /proc --dev /dev sh -c 'cat work/file closed/file; echo more > work/from-inside'`
      const ran = Bun.spawnSync([...asUser, '/bin/sh', '-c', readFileSync(AGENT_VIEW, 'utf8'), 'agent-view', '/bin/sh', '-c', command], { cwd: open, env: env({ NEXGILE_VIEW_HIDDEN: join(open, 'closed') }) })
      expect(String(ran.stdout)).toBe('a file of the project')
      expect(readFileSync(join(open, 'work', 'from-inside'), 'utf8')).toBe('more\n')
    } finally {
      rmSync(open, { recursive: true, force: true })
    }
  })

  it('does not start when something could not be done', () => {
    // where it would begin is hidden
    expect(shell('echo started', { cwd: own('own', 'somebody') })).toMatchObject({ code: 125, out: expect.not.stringContaining('started') })
  })

  it('goes on with the folder of its chat when the runner empties it', async () => {
    const folder = own('own', 'mine')
    const inode = statSync(folder).ino
    const through = throughAgentView('/bin/sh', 'mine')!
    const child = Bun.spawn([through.program, '-c', 'echo ready; while [ ! -e "$0/later" ]; do sleep 0.02; done; cat "$0/later"', folder], { cwd: work, env: env(through.env), stdout: 'pipe' })
    const reader = child.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('ready\n')
    mkdirSync(join(folder, 'deep', 'er'), { recursive: true })
    emptyFolder(folder)
    emptyFolder(at('nowhere'))
    expect(statSync(folder).ino).toBe(inode)
    expect(() => statSync(join(folder, 'note'))).toThrow('ENOENT')
    writeFileSync(join(folder, 'next'), 'for the next person')
    writeFileSync(join(folder, 'later'), 'for the next person')
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('for the next person')
    writeFileSync(join(folder, 'note'), 'of mine in own')
  })

  it('has the folders of a chat that begins, before the runner puts anything in them', () => {
    const { NEXGILE_VIEW_SHOWN: shown } = throughAgentView('/bin/sh', 'new')!.env
    for (const folder of ['git', 'cloud', 'own'] as const) {
      expect(shown!.split(':')).toContain(own(folder, 'new'))
      expect(statSync(own(folder, 'new')).mode & 0o777).toBe(0o700)
    }
  })

  it('starts anew when there is a folder that it could not see', () => {
    const before = agentViewKey(throughAgentView('/bin/sh', 'mine')!.env)
    expect(agentViewKey(throughAgentView('/bin/sh', 'mine')!.env)).toBe(before)
    mkdirSync(at('data', 'config', 'skills'))
    expect(agentViewKey(throughAgentView('/bin/sh', 'mine')!.env)).not.toBe(before)
    expect(shell(`echo x > '${at('data', 'config', 'skills', 'new')}'`).code).toBe(0)
  })
})

describe.skipIf(!!skip)('a search of the program for all other models', () => {
  it('runs without what is hidden, and its commands get another rg', () => {
    const programs = at('programs')
    mkdirSync(programs)
    writeFileSync(join(programs, 'rg'), '#!/bin/sh\ncat "$1"\n')
    chmodSync(join(programs, 'rg'), 0o755)
    const path = [programs, process.env.PATH].join(delimiter)
    const its = { ...env(), PATH: path, ...searchesThroughAgentView('mine', path) }
    const search = (file: string) => spawnSync(agentSearch('rg')!, [file], { cwd: work, env: its, encoding: 'utf8' }).stdout
    expect(search(join(own('own', 'mine'), 'note'))).toBe('of mine in own')
    expect(search(join(own('own', 'somebody'), 'note'))).toBe('')
    expect(search('file')).toBe(readFileSync(join(work, 'file'), 'utf8'))
    expect(Bun.which('rg', { PATH: its.PATH })).toBe(join(AGENT_SEARCH, 'rg'))
    expect(stripDeniedCommandEnv(its).PATH).toBe(path)
    expect(spawnSync(join(AGENT_SEARCH, 'rg'), ['x'], { env: { PATH: '/usr/bin/none' } }).status).not.toBe(0)
  })

  it('has its programs in the repository, where the image takes them from', () => {
    for (const program of [AGENT_VIEW, join(AGENT_SEARCH, 'rg')]) expect(statSync(program).mode & 0o111).toBe(0o111)
  })
})
