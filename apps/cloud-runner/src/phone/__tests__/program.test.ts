import { afterEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandLauncher, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { PhonePrograms } from '../program.ts'
import { until } from './support.ts'

/** The emulator runs in a workspace, which is Linux. Its two programs are scripts of bash here. */
const notOnWindows = test.skipIf(process.platform === 'win32')

let folder = ''
let programs: PhonePrograms
const ended: string[] = []
const asked: LaunchRequest[] = []

const STAYS = 'while [ -d $HERE ]; do sleep 0.05; done'

/** The keeper as it is, in no sandbox, with two programs that say how they were called. No sandbox takes them along when the test ends, so they go with their folder. */
function made({ emulator = `trap "echo ended >> $HERE/calls; exit 0" TERM; ${STAYS}`, bridge = STAYS, isSlow = false }: { emulator?: string; bridge?: string; isSlow?: boolean } = {}): void {
  folder = mkdtempSync(join(tmpdir(), 'phone-programs-'))
  ended.length = asked.length = 0
  for (const [path, text] of [['emulator/emulator', `echo "emulator $*" >> $HERE/calls; ${emulator}`], ['platform-tools/adb', `echo "adb $*" >> $HERE/calls; ${bridge}`]] as const) {
    const place = join(folder, 'tools', path)
    mkdirSync(join(place, '..'), { recursive: true })
    writeFileSync(place, `#!/bin/bash\nHERE=${folder}\n${text}\n`)
    chmodSync(place, 0o755)
  }
  const launch = (async (request: LaunchRequest) => {
    asked.push(request)
    return { file: request.command, args: request.args, env: { ...process.env, ...request.env }, inboundSocket: '/nowhere' }
  }) as unknown as CommandLauncher
  programs = new PhonePrograms({
    launch, dataFolder: join(folder, 'data'), tools: join(folder, 'tools'), layers: join(folder, 'layers'), ownPorts: join(folder, 'own'), devices: isSlow ? [] : ['/dev/kvm'], isSlow, runtime: process.execPath, cores: 8,
    onEnded: (id, how, said) => { ended.push(`${id} ${how} ${said.trim()}`) },
  })
}
const calls = () => (existsSync(join(folder, 'calls')) ? readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n') : [])

afterEach(async () => {
  programs.kill()
  await Bun.sleep(80)
  rmSync(folder, { recursive: true, force: true })
})

notOnWindows('one sandbox for all phones, with the processor\'s virtualisation and no secrets; the emulator is told what it is', async () => {
  made()
  await programs.start('phone-1', 0, 'android-15')
  await programs.start('phone-2', 1, 'android-11')
  await until(() => calls().length === 3)
  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ purpose: 'engine', devices: ['/dev/kvm'], writable: [join(folder, 'data/home')], ports: join(folder, 'own') })
  expect(asked[0]!.env).not.toHaveProperty('ANDROID_I_WANT_MY_TCG')
  expect(calls().sort()).toEqual([
    'adb -L tcp:localhost:5037 nodaemon server',
    'emulator -avd phone-1-android-15 -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -gpu swiftshader_indirect -accel on -ports 5554,5555 -grpc 8554',
    'emulator -avd phone-2-android-11 -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -gpu swiftshader_indirect -accel on -ports 5556,5557 -grpc 8555',
  ])
  const config = readFileSync(join(folder, 'data/home/avd/phone-1-android-15.avd/config.ini'), 'utf8')
  for (const line of ['image.sysdir.1 = system-images/android-15/', 'hw.lcd.width = 720', 'hw.lcd.height = 1280', 'hw.ramSize = 2048', 'hw.cpu.ncore = 4', 'PlayStore.enabled = false']) expect(config).toContain(line)
  expect(programs.isKnown('phone-1', 'android-15')).toBe(true)
  expect(programs.isKnown('phone-1', 'android-11')).toBe(false)
  programs.forget('phone-1', 'android-15')
  expect(programs.isKnown('phone-1', 'android-15')).toBe(false)
})

notOnWindows('stop: it may put away what it has, nobody hears of it, and the next one of that name waits for it', async () => {
  made({ emulator: 'trap "sleep 0.3; echo ended >> $HERE/calls; exit 0" TERM; while [ -d $HERE ]; do sleep 0.05; done' })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => calls().length === 2)
  programs.stop('phone-1')
  programs.stop('phone-1')
  await programs.start('phone-1', 0, 'android-15')
  await until(() => calls().filter(one => one.startsWith('emulator')).length === 2)
  expect(calls().filter(one => !one.startsWith('adb')).map(one => one.split(' ')[0])).toEqual(['emulator', 'ended', 'emulator'])
  expect(ended).toEqual([])
})

notOnWindows('links that somebody who came out of a phone left in its folder lead the runner nowhere', async () => {
  made()
  const other = join(folder, 'other')
  mkdirSync(join(other, 'phone-1-android-15.avd'), { recursive: true })
  for (const name of ['settings', 'phone-1-android-15.avd/config.ini']) writeFileSync(join(other, name), 'as it was')
  const isAsItWas = () => {
    expect(readdirSync(other).sort()).toEqual(['phone-1-android-15.avd', 'settings'])
    for (const name of ['settings', 'phone-1-android-15.avd/config.ini']) expect(readFileSync(join(other, name), 'utf8')).toBe('as it was')
  }
  const home = join(folder, 'data/home')
  const avd = join(home, 'avd/phone-1-android-15.avd')
  mkdirSync(avd, { recursive: true })
  const files = [join(avd, 'config.ini'), join(home, 'avd/phone-1-android-15.ini'), join(home, '.emulator_console_auth_token')]
  for (const file of files) symlinkSync(join(other, 'settings'), file)
  await programs.start('phone-1', 0, 'android-15')
  for (const file of files) expect(lstatSync(file).isFile()).toBe(true)
  isAsItWas()
  programs.stop('phone-1')
  rmSync(avd, { recursive: true })
  symlinkSync(join(other, 'phone-1-android-15.avd'), avd)
  await expect(programs.start('phone-1', 0, 'android-15')).rejects.toThrow()
  isAsItWas()
  // Emptied, it is a new one again
  programs.forget('phone-1', 'android-15')
  expect(existsSync(avd)).toBe(false)
  rmSync(join(home, 'avd'), { recursive: true })
  symlinkSync(other, join(home, 'avd'))
  expect(() => programs.forget('phone-1', 'android-15')).toThrow()
  isAsItWas()
})

notOnWindows('one that ends by itself says so with its last words; without a phone the sandbox goes, and comes again', async () => {
  made({ emulator: 'echo "FATAL | no room"; exit 1' })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => ended.length === 1)
  expect(ended).toEqual(['phone-1 exit 1 FATAL | no room'])
  await programs.start('phone-1', 0, 'android-15')
  await until(() => ended.length === 2)
  expect(asked).toHaveLength(2)
  await expect(programs.open(5037)).rejects.toThrow('The phone went away.')
})

notOnWindows('without virtualisation it is told to calculate the processor', async () => {
  made({ isSlow: true })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => calls().length === 2)
  expect(asked[0]!.env).toMatchObject({ ANDROID_I_WANT_MY_TCG: 'yes' })
  expect(asked[0]).not.toHaveProperty('devices')
  expect(calls().find(one => one.startsWith('emulator'))).toContain('-accel off')
})

notOnWindows('the emulator hears nothing of the sandbox\'s proxy: it would take it for the phone\'s own way to the workspace', async () => {
  const names = ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY']
  const before = names.map(name => process.env[name])
  for (const name of names) process.env[name] = 'http://127.0.0.1:3128'
  try {
    made({ emulator: `echo "knows $(env | grep -icE '^(https?|all)_proxy=')" >> $HERE/calls; ${STAYS}`, bridge: `echo "bridge $(env | grep -icE '^(https?|all)_proxy=')" >> $HERE/calls; ${STAYS}` })
    await programs.start('phone-1', 0, 'android-15')
    await until(() => calls().filter(one => /^(knows|bridge)/.test(one)).length === 2)
    expect(calls().filter(one => /^(knows|bridge)/.test(one)).sort()).toEqual(['bridge 6', 'knows 0'])
  } finally {
    for (const [i, name] of names.entries()) {
      if (before[i] === undefined) delete process.env[name]
      else process.env[name] = before[i]
    }
  }
})

notOnWindows('a bridge that does not stay up ends the phone with its words', async () => {
  made({ bridge: 'echo "F adb: listening on specified hostname currently unsupported" >&2; exit 134' })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => ended.length === 1)
  expect(ended).toEqual(['phone-1 exit 134 adb: F adb: listening on specified hostname currently unsupported'])
})

notOnWindows('a bridge that a command ended comes again, however often', async () => {
  made({ bridge: 'exit 0' })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => calls().filter(one => one.startsWith('adb')).length === 6)
  expect(ended).toEqual([])
})
