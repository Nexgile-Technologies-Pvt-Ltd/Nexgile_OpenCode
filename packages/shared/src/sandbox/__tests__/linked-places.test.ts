/**
 * Places that a link leads to. Whoever keeps their settings in a repository has `~/.ssh` as a link into it, so the keys lie in a folder that no list names; and an
 * agent, which writes in its own folders, can put a link to a hidden place where the next command gets a folder. For real under bubblewrap, and as the plans of macOS
 * and of Windows say it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSandboxPlan, buildSeatbeltProfile, detectSandboxBackend, type SandboxPlanInput } from '../backends.ts'
import { SessionSandbox } from '../session-sandbox.ts'
import { normalizeSandboxSettings } from '../settings.ts'

const isLinuxSandbox = process.platform === 'linux' && (await detectSandboxBackend('linux')).kind === 'bwrap'

describe.skipIf(!isLinuxSandbox)('in a real sandbox (bubblewrap)', () => {
  let home = ''
  const at = (path: string) => join(home, path)
  beforeAll(() => {
    // Not under /tmp: the sandbox has a folder of its own there
    home = mkdtempSync('/var/tmp/nx-linked-')
    for (const folder of ['dotfiles/ssh', 'dotfiles/aws', '.kube', 'work/repo', 'disk/app/workspaces/w/sessions/s']) mkdirSync(at(folder), { recursive: true })
    for (const file of ['dotfiles/ssh/id', 'dotfiles/aws/credentials', 'dotfiles/npmrc', '.kube/config', 'disk/app/keys.enc']) writeFileSync(at(file), `KEY ${file}\n`)
    writeFileSync(at('dotfiles/vimrc'), 'set number\n')
    symlinkSync(at('dotfiles/ssh'), at('.ssh'))
    symlinkSync('dotfiles/aws', at('.aws'))
    symlinkSync(at('dotfiles/npmrc'), at('.npmrc'))
    symlinkSync('/dev/null', at('.netrc'))
    symlinkSync(at('disk/app'), at('.app'))
  })
  afterAll(() => rmSync(home, { recursive: true, force: true }))

  async function run(command: string, { cwd = 'work', also = [], app = 'none' }: { cwd?: string; also?: string[]; app?: string } = {}) {
    const sandbox = new SessionSandbox({
      sessionId: 'linked', homeDir: home, configDir: at(app), loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'open' }), additionalDirectories: () => also.map(at),
      ...(app === 'none' ? {} : { sessionPath: at(`${app}/workspaces/w/sessions/s`), workspaceRootPath: at(`${app}/workspaces/w`) }),
    })
    try {
      const plan = await sandbox.wrapSpawn('bash', ['-c', command], at(cwd))
      expect(plan.sandboxed).toBe(true)
      const { stdout, stderr } = spawnSync(plan.file, plan.args, { cwd: at(cwd), encoding: 'utf8', env: { ...process.env, ...plan.env } })
      return stdout + stderr
    } finally {
      await sandbox.dispose()
    }
  }
  const KEYS = ['.ssh/id', 'dotfiles/ssh/id', '.aws/credentials', 'dotfiles/aws/credentials', '.npmrc', 'dotfiles/npmrc', '.kube/config']
  const readKeys = () => `cat ${KEYS.map(at).join(' ')}; cat ${at('dotfiles/vimrc')}; echo x > /dev/null && echo end`

  it('hides the keys at both places, and leaves what lies beside them', async () => {
    for (const cwd of ['work', 'dotfiles', '.']) {
      const said = await run(readKeys(), { cwd })
      expect([cwd, said.includes('KEY'), said.includes('set number'), said.includes('end\n')]).toEqual([cwd, false, true, true])
    }
  })

  it('opens nothing hidden through a link in the place of a folder that a command gets', async () => {
    const planted: [string, string][] = [['inside', '../../.kube'], ['around', '../..'], ['whole', at('.kube')], ['twice', 'inside'], ['linked', '../../.ssh']]
    for (const [name, target] of planted) {
      symlinkSync(target, at(`work/repo/${name}`))
      for (const where of [{ cwd: `work/repo/${name}` }, { also: [`work/repo/${name}`] }]) {
        const said = await run(`${readKeys()}; echo x > ${at('.kube/new')}; echo x > ${at('.ssh/new')}`, where)
        expect([name, said.includes('KEY'), existsSync(at('.kube/new')), existsSync(at('dotfiles/ssh/new'))]).toEqual([name, false, false, false])
      }
    }
  })

  it('shows the folder that a person chose to work in, also when keys are kept there', async () => {
    expect(await run('cat id', { cwd: 'dotfiles/ssh' })).toBe('KEY dotfiles/ssh/id\n')
  })

  it('works with the folder of the app on another disk', async () => {
    const said = await run(`echo kept > ${at('.app/workspaces/w/sessions/s/note')} && cat ${at('disk/app/workspaces/w/sessions/s/note')}; cat ${at('.app/keys.enc')} ${at('disk/app/keys.enc')}`, { app: '.app' })
    expect([said.startsWith('kept\n'), said.includes('KEY'), existsSync(at('disk/app/workspaces/w/sessions/s/note'))]).toEqual([true, false, true])
  })
})

const input: SandboxPlanInput = {
  backend: 'bwrap', file: 'bash', args: ['-c', 'true'], cwd: '/home/me/project', tmpDir: '/tmp/own', network: 'open', readable: [], writable: ['/home/me/project'], hidden: [],
}
const folder = (path: string) => ({ path, isDirectory: true })
const leadsTo = (links: Record<string, string>) => function resolve(path: string): string {
  const link = Object.keys(links).find((one) => path === one || path.startsWith(`${one}/`) || path.startsWith(`${one}\\`))
  return link ? resolve(links[link] + path.slice(link.length)) : path
}

describe('the plan', () => {
  it('follows no link in the place of a folder that it binds, wherever it leads: bubblewrap refuses it then', () => {
    const resolve = leadsTo({ '/home/me/project/sub': '/home/me/Documents', '/home/me/.app': '/disk/app', '/disk/app/sessions/s': '/home/me/Documents' })
    const args = (writable: string[]) => buildSandboxPlan({ ...input, writable, hidden: [folder('/home/me/.app')] }, resolve).args.join(' ')
    expect(args(['/home/me/project/sub'])).toContain('--bind /home/me/project/sub /home/me/project/sub')
    // only the way to the folder of the app is the real one
    expect(args(['/home/me/.app/sessions/s'])).toContain('--bind /disk/app/sessions/s /disk/app/sessions/s')
    const inHiddenHome = buildSandboxPlan({ ...input, readable: ['/home/me/.app/docs'], hidden: [folder('/home/me'), folder('/home/me/.app')] }, resolve).args.join(' ')
    expect(inHiddenHome).toContain('--ro-bind-try /disk/app/docs /disk/app/docs')
    for (const one of ['/home/me/project/sub', '/home/me/.app/sessions/s']) expect(args([one])).not.toContain('Documents')
  })

  it('leaves out a folder that is a link from one part of a hidden folder to another, which an older bubblewrap would follow', () => {
    const resolve = leadsTo({ '/home/me/.app': '/disk/app', '/disk/app/worktrees/one/sub': '/disk/app' })
    const args = (said: string) => buildSandboxPlan({ ...input, writable: [], readable: [said], hidden: [folder('/home/me/.app')] }, resolve).args.join(' ')
    for (const app of ['/home/me/.app', '/disk/app']) {
      expect(args(`${app}/worktrees/one/sub`)).not.toMatch(/--ro-bind(-try)? \/disk\/app/)
      expect(args(`${app}/worktrees/one`)).toContain('--ro-bind-try /disk/app/worktrees/one /disk/app/worktrees/one')
    }
  })

  it('shows no name of what lies in a folder that is hidden as a whole', () => {
    const args = (readable: string[]) => buildSandboxPlan({ ...input, readable, hidden: [folder('/home/me'), folder('/home/me/.ssh'), { path: '/home/me/notes/.netrc', isDirectory: false }] }, (path) => path).args.join(' ')
    expect(args([])).not.toMatch(/\.ssh|\.netrc/)
    expect(args(['/home/me/notes'])).toMatch(/--tmpfs \/home\/me .*--ro-bind-try \/home\/me\/notes \/home\/me\/notes .*--ro-bind \/dev\/null \/home\/me\/notes\/\.netrc/)
  })

  it('macOS: what is hidden in a folder that came back is hidden again, and what came back in there too', () => {
    const resolve = leadsTo({ '/home/me/.ssh': '/home/me/project/dotfiles/ssh' })
    const profile = (more: Partial<SandboxPlanInput>) => buildSeatbeltProfile({ ...input, backend: 'sandbox-exec', hidden: [folder('/home/me'), folder('/home/me/.ssh')], ...more }, resolve).split('\n').slice(5)
    expect(profile({})).toEqual([
      '(deny file-read* file-write* (subpath "/home/me") (subpath "/home/me/.ssh") (subpath "/home/me/project/dotfiles/ssh"))',
      '(allow file-read* (subpath "/home/me/project"))',
      '(allow file-write* (subpath "/home/me/project"))',
      '(deny file-read* file-write* (subpath "/home/me/project/dotfiles/ssh"))',
      '(allow file-read-metadata (literal "/home/me"))',
    ])
    expect(profile({ readable: ['/home/me/project/dotfiles/ssh/public'], writable: ['/home/me/project', '/home/me/project/dotfiles/ssh/own'] }).slice(-4)).toEqual([
      '(deny file-read* file-write* (subpath "/home/me/project/dotfiles/ssh"))',
      '(allow file-read* (subpath "/home/me/project/dotfiles/ssh/public") (subpath "/home/me/project/dotfiles/ssh/own"))',
      '(allow file-write* (subpath "/home/me/project/dotfiles/ssh/own"))',
      '(allow file-read-metadata (literal "/home/me/project/dotfiles/ssh") (literal "/home/me/project/dotfiles") (literal "/home/me/project") (literal "/home/me"))',
    ])
  })

  it('macOS: a link in the place of a folder opens nothing, the real place of a hidden folder that the app names does', () => {
    const resolve = leadsTo({ '/home/me/project/sub': '/home/me/.ssh', '/home/me/.app': '/Volumes/Data/app' })
    const profile = (writable: string[]) => buildSeatbeltProfile({ ...input, backend: 'sandbox-exec', writable, hidden: [folder('/home/me/.ssh'), folder('/home/me/.app')] }, resolve).split('\n').slice(6)
    expect(profile(['/home/me/project/sub'])).toEqual([])
    expect(profile(['/Volumes/Data/app/sessions/s'])).toEqual(['(allow file-read* (subpath "/Volumes/Data/app/sessions/s"))', '(allow file-write* (subpath "/Volumes/Data/app/sessions/s"))', '(allow file-read-metadata (literal "/Volumes/Data/app/sessions") (literal "/Volumes/Data/app"))'])
  })

  it('Windows: the same in its Linux', () => {
    const resolve = leadsTo({ 'C:\\Users\\Me\\.ssh': 'D:\\dotfiles\\ssh', 'C:\\Users\\Me\\Project\\sub': 'D:\\dotfiles\\ssh' })
    const args = (writable: string[]) => buildSandboxPlan({ ...input, backend: 'wsl', cwd: 'C:\\Users\\Me\\Project', writable, hidden: [folder('C:\\Users\\Me\\.ssh')] }, resolve).args.join(' ')
    expect(args(['C:\\Users\\Me\\Project'])).toContain('--tmpfs /mnt/d/dotfiles/ssh --bind /mnt/c/Users/Me/Project /mnt/c/Users/Me/Project')
    expect(args(['C:\\Users\\Me\\Project\\sub'])).not.toContain('--bind /mnt/d')
  })
})
