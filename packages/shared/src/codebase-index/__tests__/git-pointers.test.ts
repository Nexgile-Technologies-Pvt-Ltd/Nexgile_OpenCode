/**
 * RPO-11: what a repository names instead of holding it. `.gitmodules` is compared with Git's own reading of the same
 * text; the addresses with what a hostile file can say; a pointer of Git LFS with everything that only looks like one.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isConnectedAt,
  isKnownHost,
  isSubmodulePath,
  lfsPointerOf,
  locateSubmodule,
  parseGitmodules,
  SUBMODULE_LIMITS,
  submoduleAddress,
  submoduleName,
  submoduleOf,
  unreadSubmodules,
  type Submodule,
} from '../git-pointers.ts'

const dir = mkdtempSync(join(tmpdir(), 'git-pointers-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const PARENT = 'https://github.com/acme/shop.git'
const OID = 'a'.repeat(64)
const POINTER = `version https://git-lfs.github.com/spec/v1\noid sha256:${OID}\nsize 48213211\n`

describe('a file kept in Git LFS', () => {
  test('its pointer is told from every other text', () => {
    expect(lfsPointerOf(POINTER)).toEqual({ oid: OID, size: 48213211 })
    expect(lfsPointerOf(POINTER.replaceAll('\n', '\r\n'))).toEqual({ oid: OID, size: 48213211 })
    expect(lfsPointerOf(POINTER.trimEnd())).toEqual({ oid: OID, size: 48213211 })
    expect(lfsPointerOf(`version https://git-lfs.github.com/spec/v1\next-0-foo sha256:${'b'.repeat(64)}\noid sha256:${OID}\nsize 5\n`)).toEqual({ oid: OID, size: 5 })
    for (const text of [
      '',
      'version https://git-lfs.github.com/spec/v1\n',
      `The first line is version https://git-lfs.github.com/spec/v1\noid sha256:${OID}\nsize 5\n`,
      `version https://git-lfs.github.com/spec/v1\noid sha256:${OID.slice(1)}\nsize 5\n`,
      `version https://git-lfs.github.com/spec/v1\noid sha256:${OID}\nsize -5\n`,
      `version https://git-lfs.github.com/spec/v1\noid sha256:${OID}\nsize 5\n\nThis is a page about pointers.\n`,
      `version https://example.com/spec/v1\noid sha256:${OID}\nsize 5\n`,
      POINTER + '\n'.repeat(1024),
    ]) expect([text.slice(0, 80), lfsPointerOf(text)]).toEqual([text.slice(0, 80), null])
  })
})

/** The same text as Git reads it. */
function asGit(text: string): Map<string, string | null> {
  const file = join(dir, 'gitmodules')
  writeFileSync(file, text)
  const sections = new Map<string, Record<string, string>>()
  for (const row of execFileSync('git', ['config', '-z', '-f', file, '--list'], { encoding: 'utf8' }).split('\0').filter(Boolean)) {
    const [name, ...value] = row.split('\n')
    const m = /^submodule\.([\s\S]*)\.(path|url)$/.exec(name!)
    if (m) sections.set(m[1]!, { ...sections.get(m[1]!), [m[2]!]: value.join('\n') })
  }
  return new Map([...sections.values()].flatMap(s => (s.path ? [[s.path.replace(/\/+$/, ''), s.url || null] as const] : [])))
}

describe('.gitmodules', () => {
  test('is read as Git reads it', () => {
    const files = [
      '[submodule "libs/core"]\n\tpath = libs/core\n\turl = ../core.git\n',
      '[submodule "a"]\n path=a\n url=https://github.com/acme/a.git # with a comment\n branch = main\n[submodule "b"]\npath = "with space/b" ; one more\nurl = "https://github.com/acme/b.git"\n',
      '; a comment\n# another\n\n[SubModule "Core"] path = c\n  URL = ./c\n[core]\n path = not-one\n url = https://x.test/y.git\n',
      '[submodule "twice"]\npath = one\nurl = https://github.com/acme/one.git\n[submodule "twice"]\npath = two\n',
      '[submodule "esc\\"aped\\\\name"]\n\tpath = "tab\\tin"\n\turl = https://github.com/acme/\\\nlong.git\n',
      '[submodule "no-url"]\n\tpath = x/y/\n[submodule "no-path"]\n\turl = https://github.com/acme/z.git\n',
      '[submodule "cmd"]\n\tpath = cmd\n\turl = ext::sh -c touch% /tmp/x\n\tupdate = !touch /tmp/x\n',
      '[submodule "spaces"]\n\tpath =    lib   \n\turl =   https://github.com/acme/lib.git   \n',
      '\ufeff[submodule "bom"]\r\n\tpath = bom\r\n\turl = ../bom.git\r\n',
    ]
    for (const text of files) expect([text, [...parseGitmodules(text)]]).toEqual([text, [...asGit(text)]])
  })

  test('says nothing where it is broken, and does not fail', () => {
    for (const text of ['', '[submodule]\npath = a\nurl = b\n', '[submodule "a"\npath = a\n', 'path = a\nurl = b\n', '\u0000\u0001', '[submodule "a"]\npath\nurl\n']) expect([...parseGitmodules(text)]).toEqual([])
  })

  test('a folder that is no folder of the repository is none', () => {
    for (const path of ['libs/core', 'with space/ü', '-x', 'a/.gitlab']) expect([path, isSubmodulePath(path)]).toEqual([path, true])
    for (const path of ['', '/etc', '../x', 'a/../../x', 'a//b', './a', '.git', 'a/.GIT/hooks', 'a\\b', 'a\nb', 'x'.repeat(1_001)]) expect([path, isSubmodulePath(path)]).toEqual([path, false])
  })
})

describe('the address of a submodule', () => {
  test('a web address and a relative one mean a repository of a host', () => {
    const cases: Array<[string, string, string]> = [
      ['https://github.com/acme/core.git', 'github.com', 'acme/core'],
      ['https://GitHub.com/acme/Core', 'github.com', 'acme/Core'],
      ['https://github.com:443/acme/core/', 'github.com', 'acme/core'],
      ['http://127.0.0.1:4010/acme/core.git', '127.0.0.1:4010', 'acme/core'],
      ['https://user:secret@github.com/acme/core.git', 'github.com', 'acme/core'],
      ['https://gitlab.example.com/tools/git/group/sub/core.git', 'gitlab.example.com', 'tools/git/group/sub/core'],
      ['../core.git', 'github.com', 'acme/core'],
      ['../../other/core', 'github.com', 'other/core'],
      ['.././core.git', 'github.com', 'acme/core'],
      ['./parts/core.git', 'github.com', 'acme/shop.git/parts/core'],
    ]
    for (const [address, host, path] of cases) expect([address, submoduleAddress(address, PARENT)]).toEqual([address, { host, path, ssh: false }])
  })

  test('an SSH address names the same repository, and is marked: nothing is fetched over SSH', () => {
    for (const address of ['git@github.com:acme/core.git', 'github.com:acme/core', 'ssh://git@github.com/acme/core.git', 'ssh://git@github.com:22/acme/core.git', 'git+ssh://git@github.com/acme/core']) {
      expect([address, submoduleAddress(address, PARENT)]).toEqual([address, { host: 'github.com', path: 'acme/core', ssh: true }])
    }
  })

  test('local paths, commands and other protocols mean none', () => {
    for (const address of [
      '', ' ', '/srv/git/core.git', 'core.git', '~/core.git', 'C:\\git\\core', 'C:/git/core', '\\\\server\\share', '//server/share',
      'file:///etc/passwd', 'file://localhost/srv/core.git', 'FILE:///x', 'ext::sh -c touch% /tmp/pwned', 'ext::sh', 'fd::17/foo', 'git://github.com/acme/core.git',
      'ftp://github.com/acme/core.git', 'javascript:alert(1)', '-oProxyCommand=touch /tmp/x', '--upload-pack=touch /tmp/x', 'ssh://-oProxyCommand=x/acme/core',
      'git@-oProxyCommand=x:acme/core', 'https://github.com/acme/../../etc/x.git', 'https://github.com/acme/%2e%2e/x.git', 'https://github.com/acme//core.git', 'https://github.com/',
      'https://github.com/acme/core.git?x=1', 'https://github.com/acme/core.git#x', 'https://git\thub.com/acme/core.git', 'https:///acme/core.git',
      '../../../../../etc/passwd', '../../..', '..', './', '../', '../../../', 'git@github.com::acme/core', 'git@github.com:/acme/core.git', `https://github.com/${'a'.repeat(2_048)}`,
    ]) expect([address, submoduleAddress(address, PARENT)]).toEqual([address, null])
    // a relative address of a repository that is itself at none
    expect(submoduleAddress('../core.git', '/srv/git/shop.git')).toBeNull()
  })

  test('is compared with the connected repositories by host and path, whatever the letters', () => {
    const core = { fullName: 'acme/core', cloneUrl: 'https://github.com/acme/core.git' }
    const at = (address: string, parent = PARENT) => submoduleAddress(address, parent)!
    for (const same of ['https://github.com/ACME/core', '../Core.git', 'git@github.com:Acme/Core.git']) expect([same, isConnectedAt(at(same), core)]).toEqual([same, true])
    for (const other of ['https://github.com.evil.test/acme/core.git', 'https://evil.test/acme/core.git', 'git@evil.test:acme/core.git', '../core2.git', 'https://github.com:8443/acme/core.git', './core.git']) {
      expect([other, isConnectedAt(at(other), core)]).toEqual([other, false])
    }
    // a GitLab under a path of its server: the web address has the path, the SSH address has not
    const lab = { fullName: 'group/sub/core', cloneUrl: 'https://git.example.com:8443/gitlab/group/sub/core.git' }
    const parent = 'https://git.example.com:8443/gitlab/group/shop.git'
    expect([at('../sub/core.git', parent), at('git@git.example.com:group/sub/core.git'), at('https://git.example.com:8443/gitlab/group/sub/core')].map(a => isConnectedAt(a, lab))).toEqual([true, true, true])
    expect([at('https://git.example.com:8443/group/sub/core'), at('git@git.example.com:sub/core.git')].map(a => isConnectedAt(a, lab))).toEqual([false, false])
    // what is connected and at no web address is never found
    expect(isConnectedAt(at('../core.git'), { fullName: 'acme/core', cloneUrl: 'nexgile:acme/core' })).toBe(false)
    expect([isKnownHost(at('../x.git'), [core.cloneUrl]), isKnownHost(at('git@github.com:a/b'), [core.cloneUrl]), isKnownHost(at('https://evil.test/a/b'), [core.cloneUrl])]).toEqual([true, true, false])
  })

  test('RPO-3.3: a repository of Azure DevOps by its web address, a relative one, the short one, the one for SSH, and those from before 2018', () => {
    const core = { fullName: 'contoso/Order shop/Core lib', cloneUrl: 'https://dev.azure.com/contoso/Order%20shop/_git/Core%20lib' }
    const tools = { fullName: 'contoso/Tools/Tools', cloneUrl: 'https://dev.azure.com/contoso/Tools/_git/Tools' }
    const parent = 'https://dev.azure.com/contoso/Order%20shop/_git/web'
    const found = (raw: string) => locateSubmodule(raw, { parent, depth: 1 }, [core, tools]).connected?.fullName ?? null
    for (const raw of ['../Core%20lib', 'https://contoso@dev.azure.com/contoso/Order%20Shop/_git/core%20lib', 'git@ssh.dev.azure.com:v3/contoso/Order%20shop/Core%20lib', 'ssh://git@ssh.dev.azure.com/v3/contoso/Order%20shop/Core%20lib', 'https://contoso.visualstudio.com/Order%20shop/_git/Core%20lib', 'https://Contoso.visualstudio.com/DefaultCollection/Order%20shop/_git/Core%20lib', 'contoso@vs-ssh.visualstudio.com:v3/contoso/Order%20shop/Core%20lib']) expect({ raw, found: found(raw) }).toEqual({ raw, found: core.fullName })
    for (const raw of ['https://dev.azure.com/contoso/_git/Tools', '../../../_git/Tools', 'https://contoso.visualstudio.com/_git/Tools']) expect({ raw, found: found(raw) }).toEqual({ raw, found: tools.fullName })
    for (const raw of ['../other', 'https://dev.azure.com/fabrikam/Order%20shop/_git/Core%20lib', 'git@ssh.dev.azure.com:v3/fabrikam/Order%20shop/Core%20lib', 'git@ssh.dev.azure.com:v2/contoso/Order%20shop/Core%20lib', 'https://dev.azure.com.evil.test/contoso/_git/Tools', 'https://fabrikam.visualstudio.com/_git/Tools', 'https://contoso.visualstudio.com.evil.test/_git/Tools', '../../../../..']) expect({ raw, found: found(raw) }).toEqual({ raw, found: null })
    expect(locateSubmodule('git@ssh.dev.azure.com:v3/contoso/Order%20shop/other', { parent, depth: 1 }, [core]).state).toBe('not_connected')
  })

  test('is named by its path, with the host only when it is another one, and never with what else it says', () => {
    expect(submoduleName(submoduleAddress('https://user:secret@github.com/acme/core.git', PARENT), PARENT)).toEqual({ repository: 'acme/core', host: null })
    expect(submoduleName(submoduleAddress('https://user:secret@evil.test/acme/core.git', PARENT), PARENT)).toEqual({ repository: 'acme/core', host: 'evil.test' })
    expect(submoduleName(submoduleAddress('ext::sh -c x', PARENT), PARENT)).toEqual({ repository: null, host: null })
  })
})

test('a file is in the innermost submodule above it', () => {
  const s = (path: string, state: Submodule['state'] = 'read'): Submodule => ({ path, repository: 'acme/x', host: null, state })
  const all = [s('libs/core'), s('libs/core/deps/log', 'not_connected'), s('libs/core2')]
  expect(['libs/core', 'libs/core/src/a.ts', 'libs/core/deps/log/b.ts', 'libs/core2/a', 'libs/cor', 'libs', 'src/a.ts'].map(p => submoduleOf(all, p)?.path ?? null)).toEqual([
    'libs/core', 'libs/core', 'libs/core/deps/log', 'libs/core2', null, null, null,
  ])
  expect(unreadSubmodules(all).map(u => u.path)).toEqual(['libs/core/deps/log'])
  expect(SUBMODULE_LIMITS.depth).toBe(3)
})
