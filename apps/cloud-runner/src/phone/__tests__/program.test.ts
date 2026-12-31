import { afterEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandLauncher, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { PhonePrograms } from '../program.ts'
import { until } from './support.ts'

let folder = ''
let programs: PhonePrograms
const ended: string[] = []
const asked: LaunchRequest[] = []

/** The keeper as it is, in no sandbox, with two programs that say how they were called. */
function made({ emulator = 'trap "echo ended >> $HERE/calls; exit 0" TERM; while :; do sleep 0.05; done', isSlow = false }: { emulator?: string; isSlow?: boolean } = {}): void {
  folder = mkdtempSync(join(tmpdir(), 'phone-programs-'))
  ended.length = asked.length = 0
  for (const [path, text] of [['emulator/emulator', `echo "emulator $*" >> $HERE/calls; ${emulator}`], ['platform-tools/adb', 'echo "adb $*" >> $HERE/calls; while :; do sleep 0.05; done']] as const) {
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

test('one sandbox for all phones, with the processor\'s virtualisation and no secrets; the emulator is told what it is', async () => {
  made()
  await programs.start('phone-1', 0, 'android-15')
  await programs.start('phone-2', 1, 'android-11')
  await until(() => calls().length === 3)
  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ purpose: 'engine', devices: ['/dev/kvm'], writable: [join(folder, 'data/home')], ports: join(folder, 'own') })
  expect(asked[0]!.env).not.toHaveProperty('ANDROID_I_WANT_MY_TCG')
  expect(calls().sort()).toEqual([
    'adb -L tcp:127.0.0.1:5037 nodaemon server',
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

test('stop: it may put away what it has, nobody hears of it, and the next one of that name waits for it', async () => {
  made({ emulator: 'trap "sleep 0.3; echo ended >> $HERE/calls; exit 0" TERM; while :; do sleep 0.05; done' })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => calls().length === 2)
  programs.stop('phone-1')
  programs.stop('phone-1')
  await programs.start('phone-1', 0, 'android-15')
  await until(() => calls().filter(one => one.startsWith('emulator')).length === 2)
  expect(calls().filter(one => !one.startsWith('adb')).map(one => one.split(' ')[0])).toEqual(['emulator', 'ended', 'emulator'])
  expect(ended).toEqual([])
})

test('one that ends by itself says so with its last words; without a phone the sandbox goes, and comes again', async () => {
  made({ emulator: 'echo "FATAL | no room"; exit 1' })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => ended.length === 1)
  expect(ended).toEqual(['phone-1 exit 1 FATAL | no room'])
  await programs.start('phone-1', 0, 'android-15')
  await until(() => ended.length === 2)
  expect(asked).toHaveLength(2)
  expect(programs.open(5037)).rejects.toThrow('The phone went away.')
})

test('without virtualisation it is told to calculate the processor', async () => {
  made({ isSlow: true })
  await programs.start('phone-1', 0, 'android-15')
  await until(() => calls().length === 2)
  expect(asked[0]!.env).toMatchObject({ ANDROID_I_WANT_MY_TCG: 'yes' })
  expect(asked[0]).not.toHaveProperty('devices')
  expect(calls().find(one => one.startsWith('emulator'))).toContain('-accel off')
})
