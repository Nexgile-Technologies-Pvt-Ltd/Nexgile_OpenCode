/** What `nexgile cloud ssh-config` writes into `~/.ssh` (CLI-4): with files of this disk, and, where there is one, with the `ssh` of this computer as the judge. */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CloudPlace } from '../src/cloud/place'
import { configText, include, isIncluded, keyIn, keyOfComputer, knowHost, makeKey, ownKey, programHere, removeAll, type SshPlace, writeConfig } from '../src/cloud/ssh-files'
import { publicKeyOf } from '@nexgile/platform-client'

const base = mkdtempSync(join(tmpdir(), 'nexgile-ssh-files-'))
let n = 0
const place = (name = 'person'): SshPlace => {
  const home = join(base, `${++n}`, name)
  mkdirSync(home, { recursive: true })
  return { folder: join(home, '.ssh') }
}
const read = (at: SshPlace, name: string) => readFileSync(join(at.folder, name), 'utf8')
const shop: CloudPlace = { orgId: '01936f3c-7a2b-7c4d-8e5f-60718293a4b1', organisation: 'Acme', slug: 'acme', id: '01936f3c-7a2b-7c4d-8e5f-60718293a4b2', name: 'Shop Demo', host: 'shop-demo', repositories: [] }
const program = { command: '/opt/nexgile/bin/nexgile', args: [] }
const hasSsh = spawnSync('ssh', ['-V']).status === 0
const isPosix = process.platform !== 'win32'
/** What ssh makes of the files for this name. */
const asked = (at: SshPlace, host: string): Record<string, string> => {
  const { stdout, stderr, status } = spawnSync('ssh', ['-F', join(at.folder, 'nexgile', 'config'), '-G', host], { encoding: 'utf8' })
  if (status !== 0) throw new Error(stderr)
  return Object.fromEntries(stdout.trim().split('\n').map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]))
}

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('the key of the computer', () => {
  it('is made once, for the person alone, and is one that the platform takes', () => {
    const at = place()
    const open = keyOfComputer(at)
    expect(publicKeyOf(open)).toMatchObject({ type: 'ssh-ed25519' })
    expect(keyOfComputer(at)).toBe(open)
    if (isPosix) expect([at.folder, join(at.folder, 'nexgile'), join(at.folder, 'nexgile', 'key')].map((path) => statSync(path).mode & 0o777)).toEqual([0o700, 0o700, 0o600])
    expect(keyOfComputer(place())).not.toBe(open)
    // half of it is gone: a new pair, and not one that does not fit together
    rmSync(join(at.folder, 'nexgile', 'key'))
    expect(keyOfComputer(at)).not.toBe(open)
  })

  it.skipIf(!hasSsh)('is one that ssh-keygen reads, each of 50', () => {
    const at = place()
    mkdirSync(at.folder)
    for (let i = 0; i < 50; i++) {
      const { secret, open } = makeKey()
      const file = join(at.folder, `k${i}`)
      writeFileSync(file, secret, { mode: 0o600 })
      const said = spawnSync('ssh-keygen', ['-y', '-P', '', '-f', file], { encoding: 'utf8' })
      expect([said.stderr, said.stdout.trim().split(' ').slice(0, 2).join(' ')]).toEqual(['', open.trim().split(' ').slice(0, 2).join(' ')])
    }
  })

  it('of the person\'s own: the file, its public half, or the public half alone when the other one is in an agent', () => {
    const at = place()
    mkdirSync(at.folder)
    const { open } = makeKey()
    const file = join(at.folder, 'id_ed25519')
    expect(() => ownKey(file)).toThrow('Name the file of an SSH key whose public half lies beside it')
    writeFileSync(`${file}.pub`, open)
    expect(ownKey(file)).toEqual({ file: `${file}.pub`, open: open.trim() })
    writeFileSync(file, 'secret')
    for (const named of [file, `${file}.pub`]) expect(ownKey(named)).toEqual({ file, open: open.trim() })
  })
})

describe('the program\'s own file', () => {
  it.skipIf(!hasSsh)('is read by ssh as it was meant, also in a folder with blanks and signs', () => {
    for (const name of ['person', isPosix ? 'Jörg O\'Brien 100%' : 'Jörg O\'Brien 100%', ...(isPosix ? ['a $HOME `x`'] : [])]) {
      const at = place(name)
      keyOfComputer(at)
      expect(writeConfig(at, { places: [shop], program })).toBe(true)
      expect(writeConfig(at, { places: [shop], program })).toBe(false)
      const said = asked(at, 'shop-demo.nexgile')
      expect(said).toMatchObject({ user: 'nexgile', identitiesonly: 'yes', stricthostkeychecking: 'true', serveraliveinterval: '15', hostname: 'shop-demo.nexgile' })
      expect(said.proxycommand).toBe(`/opt/nexgile/bin/nexgile cloud ssh-line ${shop.orgId}/${shop.id}/shop-demo`)
      expect(said.identityfile!.replace(/^"|"$/g, '').replaceAll('%%', '%')).toBe(join(at.folder, 'nexgile', 'key').replaceAll('\\', '/'))
      expect(said.userknownhostsfile!.replace(/^"|"$/g, '').replaceAll('%%', '%')).toBe(join(at.folder, 'nexgile', 'known_hosts').replaceAll('\\', '/'))
      // the name with the end of its id, which the web app gives to VS Code: the same place, and the same key of it
      expect(asked(at, 'shop-demo-93a4b2.nexgile')).toMatchObject({ user: 'nexgile', proxycommand: said.proxycommand!, hostkeyalias: 'shop-demo.nexgile', identityfile: said.identityfile! })
      // another computer that happens to be called like that has nothing to do with it
      expect(asked(at, 'shop-demo').proxycommand).toBeUndefined()
    }
  })

  it('has nothing in a line for a shell that somebody else could have chosen', () => {
    const evil = { ...shop, name: 'a\nHost *\n  ProxyCommand touch /tmp/x', organisation: 'b\r\nProxyCommand y', host: 'a-host' }
    const text = configText(place(), { places: [evil], program })
    const way = `  ProxyCommand /opt/nexgile/bin/nexgile cloud ssh-line ${shop.orgId}/${shop.id}/a-host`
    expect(text.split('\n').filter((line) => /^\s*ProxyCommand/.test(line))).toEqual([way, way])
    expect(text.split('\n').filter((line) => /^(Host|Match) /.test(line))).toEqual(['Host a-host.nexgile', 'Match originalhost a-host-proxycommand-touch-tmp-x-93a4b2.nexgile', 'Host *.nexgile'])
  })

  it('names the program so that a shell finds it: blanks and quotes, and the way of Windows', () => {
    const start = (at: SshPlace, command: string, key?: string) => /ProxyCommand (.+)$/m.exec(configText(at, { places: [shop], program: { command, args: [] }, ...(key && { key }) }))![1]
    const end = `cloud ssh-line ${shop.orgId}/${shop.id}/shop-demo`
    expect(start({ ...place(), isWindows: false }, "/home/o'brien/my 100% apps/nexgile")).toBe(`'/home/o'\\''brien/my 100%% apps/nexgile' ${end}`)
    expect(start({ ...place(), isWindows: true }, 'C:\\Users\\Jörg Maier\\nexgile.exe')).toBe(`"C:\\Users\\Jörg Maier\\nexgile.exe" ${end}`)
    expect(start({ ...place(), isWindows: false }, '/bin/nexgile', '/home/a b/id')).toBe(`/bin/nexgile ${end} --identity '/home/a b/id'`)
    const windows = configText({ folder: 'C:\\Users\\Jörg Maier\\.ssh', isWindows: true }, { places: [], program })
    expect(windows).toContain('IdentityFile "C:/Users/Jörg Maier/.ssh')
  })

  it('finds the program again after an update', () => {
    expect(programHere({ kind: 'own', root: '/r', version: '1' }).command).toBe(join('/r', 'current', 'bin', isPosix ? 'nexgile' : 'nexgile.exe'))
    expect(programHere({ kind: 'checkout' }).args.at(-1)).toEndWith('main.ts')
    expect(programHere({ kind: 'brew' })).toEqual({ command: process.execPath, args: [] })
  })

  it('remembers a key of the person\'s own', () => {
    const at = place('with %')
    keyOfComputer(at)
    writeConfig(at, { places: [shop], program })
    expect(keyIn(at)).toBeUndefined()
    writeConfig(at, { places: [shop], program, key: '/keys/100%/id' })
    expect(keyIn(at)).toBe('/keys/100%/id')
  })
})

describe('the person\'s ~/.ssh/config', () => {
  const mine = 'Host work\n  HostName work.example.com\n\nHost *\n  ForwardAgent yes\n'

  it('gets one line at its top, once, and is the same as before when that is taken away', () => {
    for (const [before, mode] of [[mine, 0o600], [mine.replaceAll('\n', '\r\n'), 0o644], ['', 0o600], ['Host x', 0o600], [`\ufeff${mine}`, 0o600]] as const) {
      const at = place()
      mkdirSync(at.folder)
      const file = join(at.folder, 'config')
      writeFileSync(file, before)
      chmodSync(file, mode)
      expect(isIncluded(at)).toBe(false)
      expect(include(at)).toBe(true)
      const after = read(at, 'config')
      expect(after.replace('\ufeff', '').split(/\r?\n/).slice(0, 4)).toEqual([expect.stringMatching(/^# >>> nexgile/), 'Include nexgile/config', '# <<< nexgile', ''])
      expect(after.endsWith(before.replace('\ufeff', ''))).toBe(true)
      expect(isIncluded(at)).toBe(true)
      expect(include(at)).toBe(false)
      if (isPosix) expect(statSync(file).mode & 0o777).toBe(mode)
      expect(removeAll(at)).toBe(true)
      expect(read(at, 'config')).toBe(before)
      expect(removeAll(at)).toBe(false)
      expect(readdirSync(at.folder)).toEqual(['config'])
    }
  })

  it('is made when there is none, for the person alone', () => {
    const at = place()
    include(at)
    expect(read(at, 'config')).toContain('Include nexgile/config')
    if (isPosix) expect(statSync(join(at.folder, 'config')).mode & 0o777).toBe(0o600)
    expect(removeAll(place())).toBe(false)
  })

  it('puts the line back to the top when the person wrote something above it', () => {
    const at = place()
    include(at)
    writeFileSync(join(at.folder, 'config'), `Host above\n  User x\n${read(at, 'config')}${mine}`)
    expect(include(at)).toBe(true)
    const text = read(at, 'config')
    expect(text.indexOf('Include nexgile/config')).toBeLessThan(text.indexOf('Host above'))
    expect(text.match(/Include nexgile\/config/g)).toHaveLength(1)
    expect(text).toContain(mine)
  })

  it.skipIf(!isPosix)('stays a link where it is one, and says what to do when it cannot be written', () => {
    const at = place()
    mkdirSync(at.folder)
    const kept = join(at.folder, '..', 'dotfiles')
    writeFileSync(kept, mine)
    symlinkSync(kept, join(at.folder, 'config'))
    include(at)
    expect(lstatSync(join(at.folder, 'config')).isSymbolicLink()).toBe(true)
    expect(readFileSync(kept, 'utf8')).toContain('Include nexgile/config')
    if (process.getuid?.() === 0) return
    const shut = place()
    mkdirSync(shut.folder)
    writeFileSync(join(shut.folder, 'config'), mine, { mode: 0o400 })
    chmodSync(shut.folder, 0o500)
    expect(() => include(shut)).toThrow()
    chmodSync(shut.folder, 0o700)
  })

  it.skipIf(!hasSsh || !isPosix)('ssh finds the workspace through it, and the person\'s own hosts as before', () => {
    const at = place()
    mkdirSync(at.folder)
    writeFileSync(join(at.folder, 'config'), mine)
    keyOfComputer(at)
    writeConfig(at, { places: [shop], program })
    include(at)
    // ssh reads the names in a file that was named to it from there, so the line gets the whole path for this test alone
    writeFileSync(join(at.folder, 'test'), read(at, 'config').replace('Include nexgile/config', `Include ${join(at.folder, 'nexgile', 'config')}`))
    const ask = (host: string) => spawnSync('ssh', ['-F', join(at.folder, 'test'), '-G', host], { encoding: 'utf8' }).stdout
    expect(ask('shop-demo.nexgile')).toContain(`proxycommand ${program.command} cloud ssh-line`)
    expect(ask('work')).toContain('hostname work.example.com')
    expect(ask('work')).not.toMatch(/^proxycommand /m)
  })
})

describe('the keys of the workspaces', () => {
  it('stand there once each, the newest counts, and many at once lose none', async () => {
    const at = place()
    await Promise.all(Array.from({ length: 30 }, (_, i) => knowHost(at, `h${i}.nexgile`, `ssh-ed25519 KEY${i}`)))
    expect(read(at, 'nexgile/known_hosts').trim().split('\n').toSorted()).toEqual(Array.from({ length: 30 }, (_, i) => `h${i}.nexgile ssh-ed25519 KEY${i}`).toSorted())
    await knowHost(at, 'h3.nexgile', 'ssh-ed25519 NEW')
    const lines = read(at, 'nexgile/known_hosts').trim().split('\n')
    expect(lines).toHaveLength(30)
    expect(lines.filter((line) => line.startsWith('h3.'))).toEqual(['h3.nexgile ssh-ed25519 NEW'])
    await expect(knowHost(at, 'h3.nexgile', 'ssh-ed25519 A\n* ssh-ed25519 B')).rejects.toThrow('no key')
    expect(existsSync(join(at.folder, 'nexgile', 'known_hosts.lock'))).toBe(false)
  })
})
