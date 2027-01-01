/**
 * MCH-5: what `infra/runner/system/system.sh` does at the start of a runner, with a small image made up here. Installing needs the
 * image and its mounts: `infra/runner/system-smoke.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const PROGRAM = join(import.meta.dir, '../../../../../infra/runner/system/system.sh')
let root: string
let image: string
let tree: string

const put = (path: string, content = '') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content) }
const text = (path: string) => readFileSync(join(tree, path), 'utf8')
const run = (...args: string[]) => {
  const { status, stderr } = spawnSync('bash', [PROGRAM, ...args], { env: { PATH: process.env.PATH!, NEXGILE_SYSTEM: tree, NEXGILE_SYSTEM_IMAGE: image }, encoding: 'utf8' })
  return { status, stderr }
}
/** What `copy` leaves, without the bind mounts that it needs: folders in place of the links. */
const copied = () => {
  for (const folder of ['usr', 'var']) {
    for (const name of readdirSync(join(image, folder))) {
      rmSync(join(tree, folder, name))
      spawnSync('cp', ['-a', join(image, folder, name), join(tree, folder, name)])
    }
  }
  put(join(tree, 'var/.nexgile/copied'))
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nx-system-program-'))
  ;[image, tree] = [join(root, 'image'), join(root, 'system')]
  put(join(image, 'usr/bin/bash'), 'bash')
  put(join(image, 'usr/local/bin/ours'), 'one')
  put(join(image, 'usr/local/bin/away'), 'one')
  put(join(image, 'usr/local/bin/bun'), 'x')
  truncateSync(join(image, 'usr/local/bin/bun'), 5 << 20)
  put(join(image, 'var/lib/dpkg/status'), 'Package: bash\nStatus: install ok installed\n')
  put(join(image, 'etc/passwd'), 'root:x:0:0:root:/root:/bin/bash\nnexgile:x:10001:10001::/data/home:/bin/sh\n')
  put(join(image, 'etc/group'), 'root:x:0:\n')
  put(join(image, 'etc/gitconfig'), 'one')
  put(join(image, 'etc/hosts'), '127.0.0.1 localhost\n')
  put(join(image, 'etc/apt/sources.list.d/debian.sources'), 'URIs: http://deb.debian.org/debian\n')
  mkdirSync(join(image, 'etc/apt/apt.conf.d'), { recursive: true })
  mkdirSync(join(image, 'opt/node'), { recursive: true })
  mkdirSync(tree)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe.if(process.platform === 'linux')('the system folders at the start of the runner', () => {
  it('are links to the image, with a copy of its small /etc', () => {
    expect(run('start')).toEqual({ status: 0, stderr: '' })
    expect([readlinkSync(join(tree, 'usr/bin')), readlinkSync(join(tree, 'var/lib'))]).toEqual(['/opt/nexgile/image/usr/bin', '/opt/nexgile/image/var/lib'])
    expect(text('etc/gitconfig')).toBe('one')
    // No command may read the image's; a package that makes a user needs one
    expect(text('etc/shadow')).toBe('root:*:20000:0:99999:7:::\nnexgile:*:20000:0:99999:7:::\n')
    expect(text('etc/apt/sources.list.d/debian.sources')).toBe('URIs: https://deb.debian.org/debian\n')
    expect(readdirSync(join(tree, 'bin')).sort()).toEqual(['apt', 'apt-get', 'dpkg', 'runuser', 'su', 'sudo'])
    expect(readlinkSync(join(tree, 'bin/sudo'))).toBe('/opt/nexgile/libexec/system')
    expect(statSync(join(tree, 'opt/node')).isDirectory()).toBe(true)
  })

  it('are the newer image\'s after a start with one, as long as nothing was installed', () => {
    run('start')
    put(join(image, 'usr/share/new'), '')
    put(join(image, 'etc/gitconfig'), 'two')
    expect(run('start')).toEqual({ status: 0, stderr: '' })
    expect([existsSync(join(tree, 'old')), text('etc/gitconfig'), readlinkSync(join(tree, 'usr/share'))]).toEqual([false, 'two', '/opt/nexgile/image/usr/share'])
  })

  it('get the own files of a newer image with the same Debian packages, and keep what somebody changed or added', () => {
    run('start')
    copied()
    put(join(tree, 'usr/local/bin/mine'), 'mine')
    put(join(tree, 'etc/hosts.allow'), 'mine')
    put(join(tree, 'etc/group'), 'root:x:0:\nadded:x:101:\n')
    put(join(image, 'usr/local/bin/ours'), 'two!')
    put(join(image, 'usr/local/bin/new'), 'new')
    put(join(image, 'etc/new.d/settings'), 'new')
    put(join(image, 'etc/group'), 'root:x:0:\nours:x:7:\n')
    truncateSync(join(image, 'usr/local/bin/bun'), 6 << 20)
    rmSync(join(image, 'usr/local/bin/away'))
    expect(run('start')).toEqual({ status: 0, stderr: '' })
    expect(['usr/local/bin/ours', 'usr/local/bin/new', 'usr/local/bin/mine', 'etc/new.d/settings', 'etc/hosts.allow'].map(text)).toEqual(['two!', 'new', 'mine', 'new', 'mine'])
    expect(existsSync(join(tree, 'usr/local/bin/away'))).toBe(false)
    // Changed here and there: what is here stays
    expect(text('etc/group')).toContain('added')
    // A large program is not copied
    expect(readlinkSync(join(tree, 'usr/local/bin/bun'))).toBe('/opt/nexgile/image/usr/local/bin/bun')
    // The next one is compared with this one
    put(join(image, 'usr/local/bin/ours'), 'three')
    truncateSync(join(image, 'usr/local/bin/bun'), 1)
    run('start')
    expect(text('usr/local/bin/ours')).toBe('three')
    expect(lstatSync(join(tree, 'usr/local/bin/bun')).isFile()).toBe(true)
  })

  it('are set aside for one with other Debian packages, until they are installed again', () => {
    run('start')
    copied()
    put(join(tree, 'var/.nexgile/status'), 'Package: bash\nStatus: install ok installed\n')
    put(join(tree, 'var/lib/dpkg/status'), 'Package: bash\nStatus: install ok installed\n\nPackage: tree\nStatus: install ok installed\n')
    put(join(image, 'var/lib/dpkg/status'), 'Package: bash\nStatus: install ok installed\nVersion: 2\n')
    expect(run('start')).toEqual({ status: 0, stderr: '' })
    expect(readdirSync(join(tree, 'old')).sort()).toEqual(['etc', 'opt', 'usr', 'var'])
    expect(readlinkSync(join(tree, 'usr/bin'))).toBe('/opt/nexgile/image/usr/bin')
    // Another newer image, before that was possible: what was installed since is remembered as well
    copied()
    put(join(tree, 'var/.nexgile/status'), 'Package: bash\nStatus: install ok installed\n')
    put(join(tree, 'var/lib/dpkg/status'), 'Package: bash\nStatus: install ok installed\n\nPackage: jq\nStatus: install ok installed\n')
    put(join(image, 'var/lib/dpkg/status'), 'Package: bash\nStatus: install ok installed\nVersion: 3\n')
    expect(run('start')).toEqual({ status: 0, stderr: '' })
    expect(readFileSync(join(tree, 'old/more'), 'utf8')).toBe('jq\n')
    expect(readFileSync(join(tree, 'old/var/lib/dpkg/status'), 'utf8')).toContain('tree')
  })

  it('have their mount points again, whatever a command put there', () => {
    run('start')
    copied()
    const outside = join(root, 'outside')
    put(join(outside, 'secret'), 'stays')
    rmSync(join(tree, 'etc/hosts'))
    symlinkSync(join(outside, 'secret'), join(tree, 'etc/hosts'))
    rmSync(join(tree, 'opt/node'), { recursive: true })
    symlinkSync(outside, join(tree, 'opt/node'))
    expect(run('start')).toEqual({ status: 0, stderr: '' })
    expect([lstatSync(join(tree, 'etc/hosts')).isFile(), lstatSync(join(tree, 'opt/node')).isDirectory()]).toEqual([true, true])
    expect(readFileSync(join(outside, 'secret'), 'utf8')).toBe('stays')
  })

  it('take the tools of a feature along to an image with other Debian packages, however often it changes', () => {
    run('start')
    copied()
    put(join(tree, 'opt/.open/usr/local/acme/tool'), 'tool')
    for (const version of [2, 3]) {
      put(join(image, 'var/lib/dpkg/status'), `Package: bash\nStatus: install ok installed\nVersion: ${version}\n`)
      expect(run('start')).toEqual({ status: 0, stderr: '' })
      expect(readFileSync(join(tree, 'old/opt/.open/usr/local/acme/tool'), 'utf8')).toBe('tool')
      // What the installation that follows does first, and then the runner is killed
      if (version === 3) continue
      copied()
      put(join(tree, 'var/.nexgile/status'), 'Package: bash\nStatus: install ok installed\n')
      spawnSync('mv', [join(tree, 'old/opt/.open'), join(tree, 'opt/')])
    }
  })

  it('are the image\'s again after a reset', () => {
    run('start')
    copied()
    mkdirSync(join(tree, 'old'))
    put(join(tree, 'opt/acme/tool'))
    const kept = statSync(join(tree, 'usr')).ino
    expect(run('reset')).toEqual({ status: 0, stderr: '' })
    expect([existsSync(join(tree, 'old')), existsSync(join(tree, 'opt/acme')), existsSync(join(tree, 'opt/node'))]).toEqual([false, false, true])
    expect(readlinkSync(join(tree, 'usr/bin'))).toBe('/opt/nexgile/image/usr/bin')
    // Commands that run have this very folder mounted
    expect(statSync(join(tree, 'usr')).ino).toBe(kept)
  })

  it('have a gpg that fetches keys through the way out of the workspace, and only the key that was asked for', () => {
    const [bin, seen] = [join(root, 'bin'), join(root, 'seen')]
    const script = (path: string, body: string) => { put(path, `#!/bin/bash\n${body}\n`); chmodSync(path, 0o755) }
    script(join(bin, 'gpg'), readFileSync(PROGRAM, 'utf8'))
    // A key server that is away, one that gives another key, one with the key; GnuPG tells what is in a file
    script(join(bin, 'curl'), `echo "curl \${*: -1}" >> ${seen}; for w in "$@"; do [ "\${was:-}" = -o ] && file=$w; was=$w; done
case "\${*: -1}" in *away.test*) exit 6 ;; *other.test*) echo 9999 > "$file" ;; *) echo "\${*: -1}" | sed 's/.*0x//' > "$file" ;; esac`)
    script(join(image, 'usr/bin/gpg'), `case "$*" in *--show-keys*) echo "pub:-:1:1:1:"; echo "fpr:::::::::AAAA$(cat "\${*: -1}"):" ;; *) echo "gpg $*" | sed 's# /tmp/[^ ]*# FILE#' >> ${seen} ;; esac`)
    const home = join(root, 'gnupg')
    put(join(home, 'dirmngr.conf'), 'disable-ipv6\nkeyserver hkp://away.test:80\nkeyserver hkps://good.test\n')
    const gpg = (...args: string[]) => {
      rmSync(seen, { force: true })
      const { status, stderr } = spawnSync(join(bin, 'gpg'), args, { env: { PATH: `${bin}:${process.env.PATH}`, NEXGILE_SYSTEM: tree, NEXGILE_SYSTEM_IMAGE: image, GNUPGHOME: home }, encoding: 'utf8' })
      return { status, stderr, seen: existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n') : [] }
    }
    expect(gpg('--verify', 'a b')).toEqual({ status: 0, stderr: '', seen: ['gpg --verify a b'] })
    const at = (server: string, key: string) => `curl https://${server}/pks/lookup?op=get&options=mr&search=0x${key}`
    expect(gpg('-q', '--keyring', 'x.gpg', '--keyserver', 'hkp://keys.test:80', '--recv-keys', '0x1234abcd', '12345678 9ABCDEF0')).toEqual({ status: 0, stderr: '', seen: [
      at('keys.test', '1234ABCD'), 'gpg -q --keyring x.gpg --import FILE', at('keys.test', '123456789ABCDEF0'), 'gpg -q --keyring x.gpg --import FILE', // gitleaks:allow: a test value, not a secret (OPS-05)
    ] })
    expect(gpg('--recv-keys', '1234ABCD').seen).toEqual([at('away.test', '1234ABCD'), at('good.test', '1234ABCD'), 'gpg --import FILE'])
    expect(gpg('--keyserver=other.test', '--recv-keys', '1234ABCD')).toEqual({ status: 2, stderr: 'gpg: keyserver receive failed: no key server gave the key 1234ABCD\n', seen: [at('other.test', '1234ABCD')] })
    expect(gpg('--recv-keys', 'a&b')).toEqual({ status: 2, stderr: 'gpg: "A&B" is not the number of a key\n', seen: [] })
  })

  it('and it says how it is used', () => {
    expect(run('nonsense').status).toBe(2)
  })
})
