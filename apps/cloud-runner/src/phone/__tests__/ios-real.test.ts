/** MCH-11: an iPhone with Apple's own simulator, on a Mac that has Xcode (`.github/workflows/machine-systems.yml` runs it): an app is built here, and used as an agent would. */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { macPhones } from '../ios/index.ts'
import { NOT_YET } from '../ios/simulators.ts'
import type { WorkspacePhones } from '../phones.ts'
import { PhoneTool } from '../tool.ts'
import { until } from './support.ts'

const ran = (file: string, args: string[]) => spawnSync(file, args, { encoding: 'utf8', timeout: 300_000 })
const hasXcode = process.platform === 'darwin' && ran('/usr/bin/xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path']).status === 0

describe.skipIf(!hasXcode)('with Apple\'s own simulator', () => {
  const folder = hasXcode ? mkdtempSync(join(homedir(), 'nexgile-phone-')) : ''
  let phones: WorkspacePhones | undefined
  afterAll(async () => {
    await phones?.shutdown()
    ran('/usr/bin/xcrun', ['simctl', '--set', join(folder, 'phones/devices'), 'delete', 'all'])
    rmSync(folder, { recursive: true, force: true })
  })

  test('an app is built for it here', () => {
    const app = join(folder, 'Notes.app')
    mkdirSync(app)
    const entry = (key: string, value: string) => `<key>${key}</key><string>${value}</string>`
    writeFileSync(join(app, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${entry('CFBundleIdentifier', 'com.example.notes')}${entry('CFBundleExecutable', 'Notes')}${entry('CFBundleName', 'Notes')}${entry('CFBundlePackageType', 'APPL')}${entry('CFBundleVersion', '1')}${entry('CFBundleShortVersionString', '1.0')}${entry('MinimumOSVersion', '16.0')}<key>UILaunchScreen</key><dict/></dict></plist>\n`)
    const built = ran('/usr/bin/xcrun', ['--sdk', 'iphonesimulator', 'swiftc', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios16.0-simulator`, join(import.meta.dir, 'fixtures/Notes.swift'), '-o', join(app, 'Notes')])
    expect([built.status, built.stderr.slice(-2_000)]).toEqual([0, expect.any(String)])
  }, 320_000)

  test('it starts, and an agent installs the app, writes a note and reads it', async () => {
    phones = await macPhones({ folder: join(folder, 'phones'), homeDir: folder })
    phones.setOffer(true, false)
    // the computer was just started, and its Xcode has never answered anybody
    await until(() => phones!.state().reason !== NOT_YET, 400_000)
    const state = phones.state()
    console.log(`[iphone] ${JSON.stringify(state)}`)
    // a Mac on which nobody is signed in, or gave the consents, says so
    if (state.status === 'not-here') {
      expect(state.reason).toMatch(/nobody was signed in|locked|Another person|System Settings/)
      return
    }
    const tool = new PhoneTool(phones)
    const run = async (command: string) => {
      const { text } = await tool.run('chat', { command }, { goOn: () => true, fileOf: (path) => (existsSync(path) ? path : null), filmFolder: folder })
      console.log(`[iphone] ${command}\n${text}`)
      return text
    }
    const pictureTo = async (name: string) => {
      const { picture } = await tool.run('chat', { command: 'screenshot' }, { goOn: () => true, fileOf: () => null, filmFolder: folder })
      if (picture && process.env.NEXGILE_TEST_PICTURES) writeFileSync(join(process.env.NEXGILE_TEST_PICTURES, name), Buffer.from(picture.data, 'base64'))
      return picture?.data.length ?? 0
    }
    let started = await run('start')
    for (let i = 0; i < 2 && started.includes('still starts'); i++) started = await run('start')
    // a second "start", while it still starts, finds it running
    expect(started).toMatch(/iPhone (?:has started|runs) as phone-1/)
    expect(await run(`install ${join(folder, 'Notes.app')}`)).toContain('Installed com.example.notes')
    expect(await run('open com.example.notes')).toBe('Opened com.example.notes.')
    // on a small Mac that has just started its simulator, the first app needs its time as well; what is there meanwhile is for whoever reads this
    let parts = ''
    for (let i = 0; i < 10; i++) {
      parts = await run('wait text "No notes yet" 30000; snapshot')
      if (parts.includes('No notes yet" is there')) break
      await run('snapshot')
      if (i % 3 === 0) await pictureTo(`iphone-${i}.jpg`)
    }
    const ref = (id: string) => new RegExp(`(@e\\d+) .* #${id}`).exec(parts)?.[1] ?? `no ${id}`
    expect(await run(`fill ${ref('title')} Grüße`)).toContain('Filled')
    await run(`click ${ref('add')}`)
    expect(await run('wait text "1: Grüße" 10000')).toContain('is there')
    await run('emulate-media --color-scheme dark; turn; snapshot; home; console 20 info --app com.example.notes')
    expect(await pictureTo('iphone.jpg')).toBeGreaterThan(5_000)
    await run('stop')
  }, 1_300_000)
})
