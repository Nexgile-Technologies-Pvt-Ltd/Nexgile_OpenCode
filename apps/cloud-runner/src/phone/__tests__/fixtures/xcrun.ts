/**
 * A made-up `xcrun simctl` (MCH-11): strict, so a call that Xcode's own would refuse is refused here too. Its phones lie in the folder that `--set` names, and
 * `<world>/xcode.json` says what this Xcode has. The words of each answer are those of Xcode 16.
 */
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

interface App { ApplicationType: 'User' | 'System'; CFBundleIdentifier: string; CFBundleExecutable: string; Path: string; DataContainer: string }
interface Phone { udid: string; name: string; state: 'Shutdown' | 'Booted'; deviceTypeIdentifier: string; isAvailable: boolean; dark: boolean; clipboard: string; language: string; place?: string; apps: Record<string, App>; running: Record<string, number>; log: string[] }

const [world = '', ...args] = process.argv.slice(2)
const xcode = JSON.parse(readFileSync(join(world, 'xcode.json'), 'utf8')) as { runtimes: object[]; bootMs: number; bootError?: string; crashes: string[]; silentMs?: number }
const say = (text: string) => process.stdout.write(text.endsWith('\n') ? text : `${text}\n`)
const fail = (code: number, ...lines: string[]): never => { process.stderr.write(`${lines.join('\n')}\n`); process.exit(code) }

if (args[0] === '--find') { say(join(world, 'Developer/usr/bin/simctl')); process.exit(0) }
if (args.shift() !== 'simctl') fail(72, 'xcrun: error: unable to find utility, not a developer tool or in PATH')
if (args.shift() !== '--set') fail(1, 'the phones of a workspace are in its own folder')
const set = args.shift()!
// a Mac that was just started
if (args.includes('runtimes') && xcode.silentMs) await Bun.sleep(xcode.silentMs)
const file = join(set, 'phones.json')
mkdirSync(set, { recursive: true })
// two calls at the same moment do not lose each other's change
for (const lock = `${file}.lock`; ;) {
  try {
    closeSync(openSync(lock, 'wx'))
    process.on('exit', () => rmSync(lock, { force: true }))
    break
  } catch { await Bun.sleep(5) }
}
const phones = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []) as Phone[]
const keep = () => writeFileSync(file, JSON.stringify(phones))
const [op = '', ...given] = args
// the options of `launch` come before the phone
const options = op === 'launch' ? given.slice(0, given.findIndex((one) => !one.startsWith('--'))) : []
const rest = given.slice(options.length)
appendFileSync(join(world, 'did'), `${args.join(' ').replaceAll(world, '')}\n`)

if (op === 'list') {
  if (rest[0] !== '--json') fail(1, 'only as JSON')
  if (rest[1] === 'runtimes') say(JSON.stringify({ runtimes: xcode.runtimes }))
  else if (rest[1] === 'devices') say(JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-18-2': phones } }))
  else fail(1, `Invalid list: ${rest[1]}`)
  process.exit(0)
}
if (op === 'create') {
  const [name, type, runtime] = rest
  if (!name || !type?.startsWith('com.apple.CoreSimulator.SimDeviceType.') || !runtime?.startsWith('com.apple.CoreSimulator.SimRuntime.')) fail(1, 'Invalid device type or runtime')
  const udid = `${crypto.randomUUID().toUpperCase()}`
  phones.push({ udid, name: name!, state: 'Shutdown', deviceTypeIdentifier: type!, isAvailable: true, dark: false, clipboard: '', language: 'en-US', apps: {}, running: {}, log: [] })
  keep()
  say(udid)
  process.exit(0)
}
const phone = phones.find(({ udid }) => udid === rest[0])
if (!phone) throw fail(148, `Invalid device: ${rest[0]}`)
const words = rest.slice(1)
const mustRun = () => { if (phone.state !== 'Booted') fail(149, 'An error was encountered processing the command (domain=com.apple.CoreSimulator.SimError, code=405):', `Unable to lookup in current state: ${phone.state}`) }
const appOf = (id = ''): App => phone.apps[id] ?? fail(4, 'An error was encountered processing the command (domain=FBSOpenApplicationServiceErrorDomain, code=4):', 'Simulator device failed to complete the requested operation.', `Underlying error (domain=FBSOpenApplicationServiceErrorDomain, code=4):`, `The request to open "${id}" failed.`)

switch (op) {
  case 'boot':
    if (phone.state === 'Booted') fail(149, 'An error was encountered processing the command (domain=com.apple.CoreSimulator.SimError, code=405):', 'Unable to boot device in current state: Booted')
    phone.state = 'Booted'
    break
  case 'bootstatus': mustRun(); if (xcode.bootError) fail(149, xcode.bootError); await Bun.sleep(xcode.bootMs); say('Device already booted, nothing to do.'); break
  case 'shutdown':
    if (phone.state !== 'Booted') fail(149, 'Unable to shutdown device in current state: Shutdown')
    Object.assign(phone, { state: 'Shutdown', running: {} })
    break
  case 'delete': phones.splice(phones.indexOf(phone), 1); break
  case 'getenv': {
    mustRun()
    const value = { SIMULATOR_MAINSCREEN_WIDTH: '1179.000000', SIMULATOR_MAINSCREEN_HEIGHT: '2556.000000', SIMULATOR_MAINSCREEN_SCALE: '3.000000', HOME: join(set, phone.udid, 'data') }[words[0]!]
    if (value) say(value)
    break
  }
  case 'io':
    mustRun()
    if (words[0] !== 'screenshot' || words[1] !== '--type=png') fail(1, 'Unknown io operation')
    copyFileSync(join(world, phone.dark ? 'dark.png' : 'light.png'), words[2]!)
    process.stderr.write('Wrote screenshot to: ' + words[2] + '\n')
    break
  case 'ui':
    mustRun()
    if (words[0] !== 'appearance') fail(1, 'Unknown option')
    if (words[1]) phone.dark = words[1] === 'dark'
    else say(phone.dark ? 'dark' : 'light')
    break
  case 'location':
    mustRun()
    if (words[0] !== 'set' || !/^-?[\d.]+,-?[\d.]+$/.test(words[1] ?? '')) fail(1, 'Invalid location')
    phone.place = words[1]!
    break
  case 'pbcopy': mustRun(); phone.clipboard = await Bun.stdin.text(); break
  case 'openurl':
    mustRun()
    if (!words[0]?.startsWith('notes:')) fail(194, 'An error was encountered processing the command (domain=NSOSStatusErrorDomain, code=-10814):', 'The operation couldn’t be completed. (OSStatus error -10814.)')
    break
  case 'install': {
    mustRun()
    const info = JSON.parse(readFileSync(join(words[0]!, 'Info.plist'), 'utf8')) as Pick<App, 'CFBundleIdentifier' | 'CFBundleExecutable'> & { isBroken?: boolean }
    if (info.isBroken) fail(22, 'An error was encountered processing the command (domain=IXErrorDomain, code=13):', 'Simulator device failed to install the application.', 'Underlying error (domain=MIInstallerErrorDomain, code=4):', '\tThe application’s Info.plist does not have a valid CFBundleVersion.')
    const data = phone.apps[info.CFBundleIdentifier]?.DataContainer ?? join(set, phone.udid, 'data', info.CFBundleIdentifier)
    for (const part of ['Documents', 'Library', 'tmp']) mkdirSync(join(data, part), { recursive: true })
    phone.apps[info.CFBundleIdentifier] = { ApplicationType: 'User', CFBundleIdentifier: info.CFBundleIdentifier, CFBundleExecutable: info.CFBundleExecutable, Path: join(set, phone.udid, crypto.randomUUID(), basename(words[0]!)), DataContainer: data }
    break
  }
  case 'listapps': mustRun(); say(JSON.stringify({ 'com.apple.Preferences': { ApplicationType: 'System', CFBundleIdentifier: 'com.apple.Preferences', CFBundleExecutable: 'Preferences', Path: '/Applications/Preferences.app' }, ...phone.apps })); break
  case 'launch': {
    mustRun()
    const id = words.at(-1)!
    appOf(id)
    if (phone.running[id] && !options.includes('--terminate-running-process')) fail(1, 'already running')
    phone.log.push(`2027-01-01 10:00:00.000 Df ${appOf(id).CFBundleExecutable}[411:1] started in ${phone.language}`)
    if (!xcode.crashes.includes(id)) phone.running[id] = 411 + phone.log.length
    say(`${id}: 411`)
    break
  }
  case 'terminate':
    mustRun()
    if (!phone.running[words[0]!]) fail(3, 'An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=3):', 'found nothing to terminate')
    delete phone.running[words[0]!]
    break
  case 'uninstall': mustRun(); rmSync(appOf(words[0]).DataContainer, { recursive: true, force: true }); delete phone.apps[words[0]!]; delete phone.running[words[0]!]; break
  case 'get_app_container': mustRun(); say(appOf(words[0]).DataContainer); break
  case 'spawn':
    mustRun()
    if (words[0] === 'launchctl' && words[1] === 'list') say(['PID\tStatus\tLabel', '52\t0\tcom.apple.SpringBoard', ...Object.entries(phone.running).map(([id, pid]) => `${pid}\t0\tUIKitApplication:${id}[7d1c][rb-legacy]`)].join('\n'))
    else if (words[0] === 'defaults' && words[1] === 'read') say(`(\n    "${phone.language}"\n)`)
    else if (words[0] === 'defaults' && words[1] === 'write') { if (words[3] === 'AppleLanguages') phone.language = words[5]! } else if (words[0] === 'log' && words[1] === 'show') {
      const program = /process == "([^"]+)"/.exec(words.join(' '))?.[1]
      say(['Timestamp               Ty Process[PID:TID]', ...phone.log.filter((line) => !program || line.includes(` ${program}[`))].join('\n'))
    } else fail(1, `no such program: ${words[0]}`)
    break
  default: fail(1, `Unrecognized subcommand: ${op}`)
}
keep()
