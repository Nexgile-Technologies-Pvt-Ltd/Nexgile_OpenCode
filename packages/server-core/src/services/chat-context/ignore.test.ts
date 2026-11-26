/**
 * QA 2026-11-10 item 1: `#folder`, `#repository`, `#git diff` and `#codebase` must honour the
 * agent ignore files (.nexgileignore, E6-4) like the agent's own tools. `#folder secret` with
 * `secret/**` ignored used to send secret/key.txt to the model.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { disposeAllCodebaseIndexes } from '@nexgile/shared/codebase-index'
import {
  checkContextFiles,
  createContextIgnore,
  resolveChatContext,
  resolveCodebaseContext,
  resolveFolderContext,
  resolveGitDiffContext,
  resolveRepositoryContext,
  suggestCodebaseArguments,
  type ContextIgnore,
} from './index'

const SECRET = 'QA-SECRET-VALUE-12345'

let base: string
let project: string
let other: string

function gitIn(dir: string, ...args: string[]): void {
  execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

beforeAll(() => {
  // The long name of the temp folder: on Windows TEMP is often an 8.3 short name (ADMINI~1), and the
  // ignore checker expands a short name through the file system, which also follows the links below
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'chat-context-ignore-')))
  project = join(base, 'project')
  write(join(project, '.nexgileignore'), [
    'secret/**',
    '*.pem',
    '/config/prod.json',
    'deep/**/private/',
    '',
  ].join('\n'))
  write(join(project, 'README.md'), '# Project\n')
  write(join(project, 'src', 'app.ts'), 'export function startApp() { return 1 }\n')
  write(join(project, 'secret', 'key.txt'), `${SECRET}\n`)
  write(join(project, 'secret', 'nested', 'more', 'token.ts'), `export const qaSecretToken = '${SECRET}'\n`)
  write(join(project, 'certs', 'server.pem'), `${SECRET} pem\n`)
  write(join(project, 'src', 'keys', 'client.pem'), `${SECRET} nested pem\n`)
  write(join(project, 'config', 'prod.json'), `{ "password": "${SECRET}" }\n`)
  write(join(project, 'config', 'dev.json'), '{ "password": "dev" }\n')
  write(join(project, 'deep', 'a', 'b', 'private', 'notes.md'), `${SECRET} deep\n`)
  write(join(project, 'deep', 'a', 'b', 'public.md'), 'public notes\n')
  // A link to an ignored file, under a name no pattern matches.
  symlinkSync(join(project, 'secret', 'key.txt'), join(project, 'src', 'innocent.txt'))
  symlinkSync(join(project, 'secret'), join(project, 'linked-secret'))
  gitIn(project, 'init', '-q', '-b', 'main')
  gitIn(project, 'add', '.')
  gitIn(project, 'commit', '-q', '-m', 'Initial commit')
  // Uncommitted changes: to ignored files, a normal file and new untracked ones.
  write(join(project, 'secret', 'key.txt'), `${SECRET} changed\n`)
  write(join(project, 'config', 'prod.json'), `{ "password": "${SECRET}-2" }\n`)
  write(join(project, 'src', 'app.ts'), 'export function startApp() { return 2 }\n')
  write(join(project, 'secret', 'new.txt'), `${SECRET} untracked\n`)
  write(join(project, 'notes.pem'), `${SECRET} untracked pem\n`)
  write(join(project, 'todo.md'), 'ship it\n')

  // A folder outside any git repository: the walk must skip ignored folders.
  other = join(base, 'plain')
  write(join(other, '.nexgileignore'), 'hidden/\n')
  write(join(other, 'a.txt'), 'alpha\n')
  write(join(other, 'hidden', 'b.txt'), `${SECRET} plain\n`)
})

afterAll(() => {
  disposeAllCodebaseIndexes()
  rmSync(base, { recursive: true, force: true })
})

const ignoreFor = (dir = project) => createContextIgnore({ workingDirectory: dir })

describe('#folder with agent ignore files', () => {
  it('refuses a folder whose content is all ignored (the QA repro: #folder secret with secret/**)', async () => {
    await expect(resolveFolderContext('secret', project, { ignore: ignoreFor() })).rejects.toThrow('Everything in secret is excluded by the agent ignore files')
  })

  it('refuses a folder the ignore file names itself', async () => {
    await expect(resolveFolderContext('deep/a/b/private', project, { ignore: ignoreFor() })).rejects.toThrow(/^deep\/a\/b\/private is excluded by \.nexgileignore \(pattern deep\/\*\*\/private\/\)/)
  })

  it('refuses a folder nested inside an ignored folder', async () => {
    await expect(resolveFolderContext('secret/nested/more', project, { ignore: ignoreFor() })).rejects.toThrow('excluded by .nexgileignore (pattern secret/**)')
    await expect(resolveFolderContext(join(project, 'deep', 'a', 'b', 'private'), project, { ignore: ignoreFor() })).rejects.toThrow('deep/**/private/')
  })

  it('refuses an ignored folder named with a trailing slash, ./ or ..', async () => {
    for (const arg of ['secret/', './secret', 'src/../secret', `${project}/secret/`, 'secret/nested']) {
      await expect(resolveFolderContext(arg, project, { ignore: ignoreFor() })).rejects.toThrow('excluded by')
    }
  })

  it('refuses a link to an ignored folder', async () => {
    await expect(resolveFolderContext('linked-secret', project, { ignore: ignoreFor() })).rejects.toThrow('excluded by the agent ignore files')
    await expect(resolveFolderContext('linked-secret/nested', project, { ignore: ignoreFor() })).rejects.toThrow('excluded by')
  })

  it('lists and reads the project without ignored files, at any depth', async () => {
    const item = await resolveFolderContext('.', project, { ignore: ignoreFor() })
    expect(item.body).not.toContain(SECRET)
    expect(item.body).not.toContain('secret/key.txt')
    expect(item.body).not.toContain('token.ts')
    expect(item.body).not.toContain('server.pem')
    expect(item.body).not.toContain('client.pem')
    expect(item.body).not.toMatch(/^config\/prod\.json$/m)
    expect(item.body).not.toContain('private/notes.md')
    expect(item.body).toContain('src/app.ts')
    expect(item.body).toContain('config/dev.json')
    expect(item.body).toContain('deep/a/b/public.md')
    expect(item.body).toMatch(/\[\d+ paths left out: excluded by the agent ignore files\]/)
  })

  it('does not read a file through a link that points at an ignored file', async () => {
    const item = await resolveFolderContext('src', project, { ignore: ignoreFor() })
    expect(item.body).toContain('innocent.txt') // the name is listed
    expect(item.body).not.toContain(SECRET) // its target's content is not
    expect(item.body).not.toContain('--- innocent.txt')
  })

  it('anchored patterns only match at the project root', async () => {
    const item = await resolveFolderContext('config', project, { ignore: ignoreFor() })
    expect(item.body).toContain('dev.json')
    expect(item.body).not.toContain('prod.json')
  })

  it('outside git, never enters an ignored folder (the folder\'s own ignore file)', async () => {
    const item = await resolveFolderContext(other, project, { ignore: ignoreFor().withRoot(other) })
    expect(item.body).toContain('a.txt')
    expect(item.body).not.toContain('b.txt')
    expect(item.body).not.toContain(SECRET)
  })

  it('reads ignored files as before when there are no rules', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'chat-context-noignore-'))
    try {
      write(join(empty, 'secret', 'key.txt'), 'visible\n')
      const item = await resolveFolderContext('secret', empty, { ignore: createContextIgnore({ workingDirectory: empty }) })
      expect(item.body).toContain('visible')
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})

describe('#repository with agent ignore files', () => {
  it('leaves ignored files out of the tree', async () => {
    const item = await resolveRepositoryContext(project, { ignore: ignoreFor() })
    expect(item.body).not.toContain('secret/key.txt')
    expect(item.body).not.toContain('secret/nested')
    expect(item.body).not.toContain('.pem')
    expect(item.body).not.toContain('config/prod.json')
    expect(item.body).not.toContain(SECRET)
    expect(item.body).toContain('src/app.ts')
    expect(item.body).toContain('excluded by the agent ignore files')
  })

  it('does not read an ignored README', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'chat-context-readme-'))
    try {
      write(join(repo, '.nexgileignore'), 'README.md\n')
      write(join(repo, 'README.md'), `${SECRET} readme\n`)
      write(join(repo, 'package.json'), '{ "name": "x" }\n')
      gitIn(repo, 'init', '-q', '-b', 'main')
      const item = await resolveRepositoryContext(repo, { ignore: createContextIgnore({ workingDirectory: repo }) })
      expect(item.body).not.toContain(SECRET)
      expect(item.body).toContain('"name": "x"')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('#git diff with agent ignore files', () => {
  it('leaves out changes to ignored files, tracked and untracked', async () => {
    const item = await resolveGitDiffContext(undefined, project, { ignore: ignoreFor() })
    expect(item.body).not.toContain(SECRET)
    expect(item.body).not.toContain('secret/key.txt')
    expect(item.body).not.toContain('secret/new.txt')
    expect(item.body).not.toContain('notes.pem')
    expect(item.body).toContain('return 2')
    expect(item.body).toContain('todo.md')
    expect(item.body).toMatch(/\[4 paths left out/)
    expect(item.label).toBe('git diff (2 files)')
  })

  it('leaves out staged changes to ignored files', async () => {
    gitIn(project, 'add', 'secret/key.txt', 'src/app.ts')
    try {
      const item = await resolveGitDiffContext('staged', project, { ignore: ignoreFor() })
      expect(item.body).not.toContain(SECRET)
      expect(item.body).toContain('return 2')
    } finally {
      gitIn(project, 'reset', '-q')
    }
  })

  it('says so when every change is in an ignored file', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'chat-context-onlyignored-'))
    try {
      write(join(repo, '.nexgileignore'), '.env\n')
      write(join(repo, 'a.ts'), 'a\n')
      gitIn(repo, 'init', '-q', '-b', 'main')
      gitIn(repo, 'add', '.')
      gitIn(repo, 'commit', '-q', '-m', 'init')
      write(join(repo, '.env'), `TOKEN=${SECRET}\n`)
      await expect(resolveGitDiffContext(undefined, repo, { ignore: createContextIgnore({ workingDirectory: repo }) })).rejects.toThrow('agent ignore files exclude')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('leaves out a file moved out of an ignored folder on its ignored side only', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'chat-context-rename-'))
    try {
      write(join(repo, '.nexgileignore'), 'secret/\n')
      write(join(repo, 'secret', 'k.txt'), `${SECRET}\nline2\nline3\n`)
      gitIn(repo, 'init', '-q', '-b', 'main')
      gitIn(repo, 'add', '.')
      gitIn(repo, 'commit', '-q', '-m', 'init')
      gitIn(repo, 'mv', 'secret/k.txt', 'public.txt')
      const item = await resolveGitDiffContext(undefined, repo, { ignore: createContextIgnore({ workingDirectory: repo }) })
      expect(item.body).not.toContain('secret/k.txt')
      expect(item.body).toContain('public.txt')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('#codebase with agent ignore files', () => {
  it('never returns snippets, other files or symbol suggestions from ignored files', async () => {
    const ignore = ignoreFor()
    const item = await resolveCodebaseContext('qaSecretToken', undefined, project, { ignore }).catch((error: Error) => error)
    if (item instanceof Error) {
      expect(item.message).toContain('No code')
    } else {
      expect(item.body).not.toContain(SECRET)
      expect(item.body).not.toContain('token.ts')
    }
    const suggestions = await suggestCodebaseArguments(project, 'qaSecret', 20, ignore)
    expect(suggestions.map(s => s.detail ?? '').join('\n')).not.toContain('secret/')
  })
})

describe('#codebase with rules the index does not know (global file, agentIgnoreFiles)', () => {
  it('filters hits, other files and suggestions through the ignore rules', async () => {
    // Stands in for a global-file rule: the index itself only reads .gitignore / .nexgileignore.
    const ignore: ContextIgnore = {
      active: true,
      check: path => (path.endsWith('app.ts') ? { relativePath: 'src/app.ts', pattern: 'app.ts', source: '~/.nexgile-opencode/nexgileignore' } : null),
      checkRead(path) { return this.check(path, false) },
      withRoot() { return this },
    }
    const before = await resolveCodebaseContext('startApp', undefined, project)
    expect(before.body).toContain('src/app.ts')
    await expect(resolveCodebaseContext('startApp', undefined, project, { ignore })).rejects.toThrow('No code')
    expect((await suggestCodebaseArguments(project, 'startApp', 20)).length).toBeGreaterThan(0)
    expect(await suggestCodebaseArguments(project, 'startApp', 20, ignore)).toEqual([])
  })
})

describe('checkContextFiles (#current, #code and Cmd/Ctrl+L editor content)', () => {
  it('names the rule for excluded files and allows the rest', async () => {
    const verdicts = await checkContextFiles([
      join(project, 'secret', 'key.txt'),
      join(project, 'secret', 'nested', 'more', 'token.ts'),
      join(project, 'src', 'keys', 'client.pem'),
      join(project, 'src', 'app.ts'),
      join(project, 'src', 'innocent.txt'), // a link to secret/key.txt
    ], ignoreFor())
    expect(verdicts).toEqual([
      { source: '.nexgileignore', pattern: 'secret/**' },
      { source: '.nexgileignore', pattern: 'secret/**' },
      { source: '.nexgileignore', pattern: '*.pem' },
      null,
      { source: '.nexgileignore', pattern: 'secret/**' },
    ])
  })

  it('applies the ignore file of the repository an editor file comes from', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'chat-context-other-repo-'))
    try {
      write(join(elsewhere, '.nexgileignore'), '*.env\n')
      write(join(elsewhere, 'prod.env'), `TOKEN=${SECRET}\n`)
      gitIn(elsewhere, 'init', '-q', '-b', 'main')
      const verdicts = await checkContextFiles([join(elsewhere, 'prod.env')], ignoreFor())
      expect(verdicts).toEqual([{ source: '.nexgileignore', pattern: '*.env' }])
    } finally {
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  it('refuses a relative path, which cannot be checked', async () => {
    expect((await checkContextFiles(['secret/key.txt'], ignoreFor()))[0]).not.toBeNull()
  })
})

describe('resolveChatContext passes the ignore rules to every provider', () => {
  it('refuses #folder secret and hides secrets from #repository and #git diff', async () => {
    const env = { workingDirectory: project, ignore: ignoreFor() }
    const folder = await resolveChatContext({ provider: 'folder', argument: 'secret' }, env)
    expect(folder.ok).toBe(false)
    if (!folder.ok) expect(folder.error).toContain('excluded by the agent ignore files')
    for (const provider of ['repository', 'git'] as const) {
      const result = await resolveChatContext({ provider }, env)
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.item.body).not.toContain(SECRET)
    }
  })

  it('applies each session folder\'s own ignore file in a multi-root session', async () => {
    const env = { workingDirectory: project, additionalDirectories: [other], ignore: createContextIgnore({ workingDirectory: project, additionalDirectories: [other] }) }
    const result = await resolveChatContext({ provider: 'folder', argument: join(other, 'hidden') }, env)
    expect(result.ok).toBe(false)
  })
})
