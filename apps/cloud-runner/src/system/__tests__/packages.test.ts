/**
 * MCH-5: the system packages as the runner has them, with a program that only notes what it was asked in place of the image's
 * (`infra/runner/system-smoke.ts` tries the real one).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SystemPackagesState } from '@nexgile/shared/protocol'
import type { LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { askedFor, besideImage, SYSTEM_MESSAGES, SystemPackages, whyFailed } from '../packages.ts'

const entry = (name: string, size = 10, status = 'install ok installed') => `Package: ${name}\nStatus: ${status}\nInstalled-Size: ${size}\nVersion: 1\n`
const auto = (name: string) => `Package: ${name}\nArchitecture: amd64\nAuto-Installed: 1\n`

let root: string
let folder: string
let asked: LaunchRequest[]
let all: SystemPackages[]
let told: SystemPackagesState[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nx-packages-'))
  folder = join(root, 'system')
  asked = []
  all = []
  told = []
  // `start` and `reset` make what a command needs, unless a file says how it fails; `apt-get` notes and waits for a file
  writeFileSync(join(root, 'program'), `#!/bin/bash
cd ${folder}
echo "$1" >> ${root}/log
case "$1" in
  start | reset)
    [ -e ${root}/broken ] && [ "$1" = start ] && { echo 'mkdir: broken'; exit 1; }
    [ -e ${root}/hopeless ] && { echo 'mkdir: hopeless'; exit 1; }
    [ "$1" = reset ] && { rm -rf etc usr var; rm -f ${root}/broken; }
    mkdir -p etc usr/{bin,lib,lib64} var/lib var/.nexgile bin opt
    for name in $(ls -d /opt/*/ 2> /dev/null); do mkdir -p ".$name"; done
    for name in etc/{hosts,hostname,resolv.conf,passwd} usr/bin/{bash,env,cat}; do rm -f $name; echo x > $name; done
    [ -e ${root}/bare ] && rm usr/bin/cat
    cp ${root}/apt-get bin/apt-get ;;
  again)
    [ -e ${root}/closed ] && { echo 'This workspace does not reach deb.debian.org.'; exit 1; }
    cat ${root}/missing > var/.nexgile/missing 2> /dev/null; rm -rf old ;;
esac
`, { mode: 0o755 })
  writeFileSync(join(root, 'apt-get'), `#!/bin/bash
echo "apt-get $*" >> ${root}/log
while [ -e ${root}/wait ]; do sleep 0.01; done
[ -e ${root}/fail ] && { cat ${root}/fail; exit 100; }
exit 0
`, { mode: 0o755 })
})
afterEach(async () => {
  for (const packages of all) await packages.shutdown()
  rmSync(root, { recursive: true, force: true })
})

const make = (more = {}) => {
  const packages = new SystemPackages({
    launch: async (request) => {
      asked.push(request)
      // "try a command in them" runs in the made-up folders
      const args = (request.args ?? []).map(arg => arg.replace(/ \/(etc|var)/g, ` ${folder}/$1`))
      return { file: request.command, args: args.map(arg => arg.replace(`test -s ${folder}/var/lib/dpkg/status`, 'true')), env: request.env }
    },
    folder, program: join(root, 'program'), timeScale: 0.05, ...more,
  })
  packages.onState(() => told.push(packages.state()))
  all.push(packages)
  return packages
}
const log = () => (existsSync(join(root, 'log')) ? readFileSync(join(root, 'log'), 'utf8').trim().split('\n') : [])
async function until(what: () => unknown, ms = 3_000): Promise<void> {
  for (const end = Date.now() + ms; !what(); await Bun.sleep(5)) if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(told.at(-1))}`)
}
/** The list of the image's packages, and what is installed beside them. */
const install = (names: string[], automatic: string[] = []) => {
  mkdirSync(join(folder, 'var/lib/dpkg'), { recursive: true })
  mkdirSync(join(folder, 'var/lib/apt'), { recursive: true })
  writeFileSync(join(folder, 'var/.nexgile/status'), entry('libc6'))
  writeFileSync(join(folder, 'var/lib/apt/extended_states'), automatic.map(auto).join('\n'))
  writeFileSync(join(folder, 'var/lib/dpkg/status'), ['libc6', ...names, ...automatic].map(name => entry(name)).join('\n'))
}

describe.skipIf(process.platform === 'win32')('the system packages of a workspace', () => {
  it('are off until they are asked for: nothing is made, and what an earlier start left is taken back', async () => {
    mkdirSync(join(folder, 'bin'), { recursive: true })
    writeFileSync(join(folder, 'ready'), '')
    writeFileSync(join(folder, 'bin/sudo'), '')
    const packages = make()
    expect(packages.state()).toEqual({ status: 'off', names: [], bytes: 0 })
    expect([existsSync(join(folder, 'ready')), existsSync(join(folder, 'bin'))]).toEqual([false, false])
    expect(() => packages.add(['jq'])).toThrow(SYSTEM_MESSAGES.off)
    await packages.setOn(false)
    expect(log()).toEqual([])
  })

  it('are ready once a command ran in the folders; the runner makes them in a sandbox that writes there alone', async () => {
    const packages = make()
    const on = packages.setOn(true)
    expect(packages.state().status).toBe('working')
    await on
    expect(packages.state()).toEqual({ status: 'ready', names: [], bytes: 0 })
    expect(existsSync(join(folder, 'ready'))).toBe(true)
    expect(asked.map(({ command, purpose, network, writable, cwd, cwdReadOnly }) => ({ command, purpose, network, writable, cwd, cwdReadOnly }))).toEqual([
      { command: join(root, 'program'), purpose: 'script', network: 'blocked', writable: [folder], cwd: '/', cwdReadOnly: true },
      { command: '/bin/bash', purpose: 'setup', network: 'blocked', writable: undefined, cwd: '/', cwdReadOnly: true },
    ])
    await packages.setOn(false)
    expect([packages.state().status, existsSync(join(folder, 'ready')), existsSync(join(folder, 'bin'))]).toEqual(['off', false, false])
    // The folders stay for the next time
    expect(existsSync(join(folder, 'usr/bin/bash'))).toBe(true)
  })

  it('install and remove one after the other, and say what they do', async () => {
    const packages = make()
    await packages.setOn(true)
    writeFileSync(join(root, 'wait'), '')
    packages.add(['jq', 'libvips42'])
    packages.remove(['tree'])
    expect(packages.state()).toMatchObject({ status: 'working', working: 'apt-get install jq libvips42' })
    install(['libvips42', 'jq'], ['libheif1'])
    rmSync(join(root, 'wait'))
    await until(() => packages.state().status === 'ready')
    expect(told.map(state => state.working)).toContain('apt-get remove tree')
    expect(log().slice(1)).toEqual(['apt-get install -y -q jq libvips42', 'apt-get purge -y -q tree', 'apt-get autoremove -y -q --purge'])
    expect(packages.state()).toMatchObject({ names: ['jq', 'libvips42'] })
    // counted with the du of Linux, where a workspace runs
    if (process.platform === 'linux') expect(packages.state().bytes).toBeGreaterThan(0)
    // They go through the workspace's network list, with the rights of any command
    expect(asked.at(-1)).toMatchObject({ purpose: 'setup', command: join(folder, 'bin/apt-get') })
    expect(asked.at(-1)!.network).toBeUndefined()
  })

  it('see what a command in a terminal installed', async () => {
    const packages = make()
    await packages.setOn(true)
    install(['postgresql-client'])
    await until(() => packages.state().names.length > 0)
    expect(told.at(-1)!.names).toEqual(['postgresql-client'])
  })

  it('are not said to be ready with the names of before, also when the clock looked a moment earlier', async () => {
    const packages = make()
    await packages.setOn(true)
    // Counting the bytes takes a while in a real folder
    Object.assign(packages, { taken: () => Bun.sleep(300).then(() => 1) })
    writeFileSync(join(root, 'wait'), '')
    packages.add(['jq'])
    await until(() => log().includes('apt-get install -y -q jq'))
    install(['jq'])
    // The clock looks every 200 ms here: the step ends while that look still counts
    await Bun.sleep(250)
    told = []
    rmSync(join(root, 'wait'))
    await until(() => told.some(state => state.status === 'ready'))
    expect(told.filter(state => state.status === 'ready').map(state => state.names)).toEqual([['jq']])
  })

  it('say why it did not work, until the next time', async () => {
    const packages = make()
    await packages.setOn(true)
    writeFileSync(join(root, 'fail'), 'Reading package lists...\nE: Unable to locate package jqq\nE: Unable to locate package jqq\n')
    packages.add(['jqq'])
    await until(() => packages.state().status === 'ready')
    expect(packages.state().reason).toBe('Unable to locate package jqq')
    rmSync(join(root, 'fail'))
    packages.add(['jq'])
    expect(packages.state().status).toBe('working')
    await until(() => packages.state().status === 'ready')
    expect(packages.state().reason).toBeUndefined()
  })

  it('get the image\'s folders back when theirs cannot be made or used, and say so', async () => {
    writeFileSync(join(root, 'broken'), '')
    const packages = make()
    await packages.setOn(true)
    expect(log()).toEqual(['start', 'reset'])
    expect(packages.state()).toMatchObject({ status: 'ready', reason: SYSTEM_MESSAGES.broken })
  })

  it('leave the workspace with the image\'s system where they cannot be had at all', async () => {
    writeFileSync(join(root, 'hopeless'), '')
    const packages = make()
    await packages.setOn(true)
    expect(packages.state()).toEqual({ status: 'unsupported', reason: SYSTEM_MESSAGES.unusable, names: [], bytes: 0 })
    expect(existsSync(join(folder, 'ready'))).toBe(false)
    expect(() => packages.add(['jq'])).toThrow(SYSTEM_MESSAGES.unusable)
    const old = make({ program: join(root, 'not-there') })
    await old.setOn(true)
    expect(old.state()).toMatchObject({ status: 'unsupported', reason: SYSTEM_MESSAGES.image })
  })

  it('do not wait for themselves when the program leaves folders in which no command can work', async () => {
    writeFileSync(join(root, 'bare'), '')
    const packages = make()
    await packages.setOn(true)
    expect([packages.state().status, packages.state().reason, log()]).toEqual(['unsupported', SYSTEM_MESSAGES.unusable, ['start', 'reset']])
    expect(existsSync(join(folder, 'ready'))).toBe(false)
  })

  for (const [what, breakIt] of [
    ['its programs', () => rmSync(join(folder, 'usr/bin'), { recursive: true })],
    ['a mount point, for a link to somewhere else', () => { rmSync(join(folder, 'etc/hosts')); symlinkSync('/data/config', join(folder, 'etc/hosts')) }],
  ] as const) {
    it(`notice that a command took away ${what}`, async () => {
      const packages = make()
      await packages.setOn(true)
      breakIt()
      await until(() => log().length > 1 && packages.state().status === 'ready')
      expect(log()).toEqual(['start', 'start'])
      expect(existsSync(join(folder, 'usr/bin/bash'))).toBe(true)
    })
  }

  it('install again what a newer image took away, and try later when that is not possible', async () => {
    mkdirSync(join(folder, 'old'), { recursive: true })
    writeFileSync(join(root, 'closed'), '')
    writeFileSync(join(root, 'missing'), 'gone-package\n')
    const packages = make({ timeScale: 0.0005 })
    await packages.setOn(true)
    await until(() => packages.state().reason)
    expect(packages.state().reason).toBe(SYSTEM_MESSAGES.againFailed('This workspace does not reach deb.debian.org.'))
    rmSync(join(root, 'closed'))
    await until(() => !existsSync(join(folder, 'old')) && packages.state().status === 'ready')
    expect(packages.state().reason).toBe(SYSTEM_MESSAGES.again('gone-package'))
    expect(asked.find(request => request.args?.[0] === 'again')).toMatchObject({ purpose: 'setup', writable: [folder] })
  })

  it('do not hang on what a command puts in place of the list', async () => {
    const packages = make()
    await packages.setOn(true)
    install(['jq'])
    await until(() => packages.state().names.length === 1)
    rmSync(join(folder, 'var/lib/dpkg/status'))
    symlinkSync('/dev/zero', join(folder, 'var/lib/dpkg/status'))
    await until(() => packages.state().names.length === 0)
    expect(packages.state().status).toBe('ready')
  })

  it('end with the runner: what runs is stopped, and nothing begins', async () => {
    const packages = make()
    await packages.setOn(true)
    writeFileSync(join(root, 'wait'), '')
    packages.add(['jq'])
    packages.add(['tree'])
    await until(() => log().length === 2)
    await packages.shutdown()
    expect(log()).toEqual(['start', 'apt-get install -y -q jq'])
    expect(existsSync(join(folder, 'ready'))).toBe(false)
  })
})

describe('what apt says', () => {
  it('is its errors, or its last sentence', () => {
    expect(whyFailed('Reading...\nE: One.\nE: Two.\nE: One.\n')).toBe('One. Two.')
    expect(whyFailed('dpkg: \u001b[31merror\u001b[0m: no\r\n\n')).toBe('dpkg: error: no')
    expect(whyFailed('')).toBe('It ended without saying why.')
    expect(whyFailed(`E: ${'x'.repeat(2_000)}`)).toHaveLength(600)
  })

  it('and which packages somebody asked for', () => {
    const image = [entry('bash'), entry('jq')].join('\n')
    const there = [entry('bash'), entry('jq'), entry('tree'), entry('libx'), entry('gone', 1, 'deinstall ok config-files'), entry('half', 1, 'install ok half-configured')].join('\n')
    expect(askedFor(there, image, auto('libx'))).toEqual(['tree'])
    expect(askedFor('', '', '')).toEqual([])
    const withVersion = (name: string, version: string, state = 'installed') => `Package: ${name}\nStatus: install ok ${state}\nInstalled-Size: 1\nVersion: ${version}`
    const [now, before] = [[withVersion('bash', '5.2-1'), withVersion('libc6', '2.41-2'), withVersion('tree', '2.2-1'), withVersion('libtree', '1'), withVersion('gone', '1', 'config-files')], [withVersion('bash', '5.2-1'), withVersion('libc6', '2.41-1')]].map(all => all.join('\n\n'))
    expect(besideImage(now!, before!, 'Package: libtree\nAuto-Installed: 1\n')).toEqual([{ name: 'libc6', version: '2.41-2', isAsked: false }, { name: 'tree', version: '2.2-1', isAsked: true }, { name: 'libtree', version: '1', isAsked: false }])
  })
})
