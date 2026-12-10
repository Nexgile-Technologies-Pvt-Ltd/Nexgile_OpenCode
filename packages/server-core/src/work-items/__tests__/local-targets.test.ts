/**
 * HND-03 step 7: where a work item can run on this computer. Remote URLs in their usual forms are read as `owner/name`
 * whatever the host (so OPS-01's fake GitHub on 127.0.0.1:4110 matches `acme/web`), local paths are not repositories,
 * and real git folders made here are matched by their `origin` (no shell).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { findLocalTargets, originUrlOf, remoteNamesRepository, repositoryOfRemote, workspaceProjectFolders } from '../local-targets'

describe('repositoryOfRemote', () => {
  it.each([
    ['https://github.com/acme/web.git', 'acme/web'],
    ['https://github.com/Acme/Web', 'acme/web'],
    ['https://github.com/acme/web/', 'acme/web'],
    ['https://user:secret@github.com/acme/web.git', 'acme/web'],
    ['http://127.0.0.1:4110/acme/web.git', 'acme/web'],
    ['ssh://git@github.com:2222/acme/web.git', 'acme/web'],
    ['git://github.com/acme/web.git', 'acme/web'],
    ['git+ssh://git@github.com/acme/web.git', 'acme/web'],
    ['git@github.com:acme/web.git', 'acme/web'],
    ['git@github.com:Acme/Web', 'acme/web'],
    ['github.com:acme/web.git', 'acme/web'],
    ['https://gitlab.com/group/sub/name.git', 'group/sub/name'],
    ['  https://github.com/acme/web.git\n', 'acme/web'],
  ])('reads %s as %s', (remote, expected) => {
    expect(repositoryOfRemote(remote)).toBe(expected)
  })

  it.each([
    [''],
    ['/srv/git/web.git'],
    ['./web'],
    ['../acme/web'],
    ['C:\\repos\\acme\\web'],
    ['C:/repos/acme/web'],
    ['file:///srv/git/acme/web.git'],
    ['https://github.com/web.git'],
    ['https://github.com/acme/../web.git'],
    ['ftp://example.com/acme/web.git'],
    ['not a url'],
  ])('reads %p as no repository', (remote) => {
    expect(repositoryOfRemote(remote)).toBeNull()
  })
})

describe('remoteNamesRepository', () => {
  it('compares owner/name case-insensitively and ignores the host', () => {
    expect(remoteNamesRepository('git@github.com:acme/web.git', 'acme/web')).toBe(true)
    expect(remoteNamesRepository('http://127.0.0.1:4110/ACME/web.git', 'Acme/Web')).toBe(true)
    expect(remoteNamesRepository('https://ghe.example.com/acme/web', 'acme/web.git')).toBe(true)
    expect(remoteNamesRepository('https://github.com/acme/web.git', 'acme/website')).toBe(false)
    expect(remoteNamesRepository('https://github.com/other/web.git', 'acme/web')).toBe(false)
    expect(remoteNamesRepository('/srv/git/acme/web.git', 'acme/web')).toBe(false)
    expect(remoteNamesRepository('https://github.com/acme/web.git', '')).toBe(false)
  })
})

describe('with real git folders', () => {
  let base: string

  async function git(cwd: string, ...args: string[]): Promise<void> {
    const child = Bun.spawn(['git', ...args], { cwd, stdout: 'ignore', stderr: 'pipe' })
    if ((await child.exited) !== 0) throw new Error(`git ${args.join(' ')}: ${await new Response(child.stderr).text()}`)
  }

  async function repo(name: string, origin?: string): Promise<string> {
    const folder = join(base, name)
    mkdirSync(folder, { recursive: true })
    await git(folder, 'init', '-q')
    if (origin) await git(folder, 'remote', 'add', 'origin', origin)
    return folder
  }

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'hnd03-targets-'))
  })

  afterAll(() => rmSync(base, { recursive: true, force: true }))

  it("reads a folder's origin, and nothing for a folder without git, without origin, or missing", async () => {
    const web = await repo('web', 'https://github.com/acme/web.git')
    expect(await originUrlOf(web)).toBe('https://github.com/acme/web.git')
    const noOrigin = await repo('no-origin')
    expect(await originUrlOf(noOrigin)).toBeNull()
    const plain = join(base, 'plain')
    mkdirSync(plain)
    expect(await originUrlOf(plain)).toBeNull()
    expect(await originUrlOf(join(base, 'missing'))).toBeNull()
  })

  it('finds the projects checked out from one of the repositories, each once, with whether its folder is trusted', async () => {
    const web = await repo('web-2', 'https://github.com/acme/web.git')
    const fakeGitHub = await repo('web-fake-github', 'http://127.0.0.1:4110/acme/web.git')
    const other = await repo('api', 'git@github.com:acme/api.git')
    const plain = join(base, 'plain-2')
    mkdirSync(plain)
    const projects = [
      { id: 'p-web', name: 'Web', folder: web },
      { id: 'p-other', name: 'API', folder: other },
      { id: 'p-plain', name: 'Notes', folder: plain },
      { id: 'p-fake', name: 'Web (fake GitHub)', folder: fakeGitHub },
      { id: 'p-missing', name: 'Gone', folder: join(base, 'gone') },
    ]
    const targets = await findLocalTargets(projects, ['acme/specs-demo', 'Acme/Web'], { trusted: folder => folder === web })
    expect(targets).toEqual([
      { projectId: 'p-web', projectName: 'Web', folder: web, repository: 'Acme/Web', trusted: true },
      { projectId: 'p-fake', projectName: 'Web (fake GitHub)', folder: fakeGitHub, repository: 'Acme/Web', trusted: false },
    ])
    expect(await findLocalTargets(projects, [])).toEqual([])
    expect(await findLocalTargets(projects, ['acme/mobile'], { trusted: () => true })).toEqual([])
  })

  it("lists the workspace's projects with a folder, leaving out archived ones and ones without a folder", () => {
    const root = join(base, 'workspace')
    mkdirSync(root)
    const withFolder = createProject(root, { name: 'With folder', workingDirectory: join(base, 'web') })
    createProject(root, { name: 'No folder' })
    const archived = createProject(root, { name: 'Archived', workingDirectory: join(base, 'api') })
    updateProject(root, archived.slug, { archivedAt: Date.now() })
    expect(workspaceProjectFolders(root)).toEqual([{ id: withFolder.id, name: 'With folder', folder: join(base, 'web') }])
  })
})
