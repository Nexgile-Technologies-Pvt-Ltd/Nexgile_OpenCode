/**
 * The program `emulator` of the made-up Android tools (MCH-8): takes the words that the real one takes, and keeps the phone beside its description.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { serveEmulator } from './emulator.ts'
import { MadeUpPhone } from './phone.ts'

const args = process.argv.slice(2)
const after = (name: string): string => args[args.indexOf(name) + 1] ?? ''
const home = process.env.ANDROID_AVD_HOME ?? ''
const name = after('-avd')
const folder = /^path=(.+)$/m.exec(readFileSync(join(home, `${name}.ini`), 'utf8'))?.[1] ?? ''
const [, bridge = 5555] = after('-ports').split(',').map(Number)
const api = /system-images\/android-11\//.test(readFileSync(join(folder, 'config.ini'), 'utf8')) ? 30 : 35
const keptFile = join(folder, 'made-up.json')
/** From its start until it can be used, as with a real one. */
const BOOT_MS = Number(process.env.MADE_UP_BOOT_MS ?? 3_000)

/** Whole or not at all, as the storage of a real one: it is killed at any moment. */
const keep = (kept: string): void => {
  writeFileSync(`${keptFile}.new`, kept)
  renameSync(`${keptFile}.new`, keptFile)
}
const phone = new MadeUpPhone({ api, keep, fetch: ask })
if (existsSync(keptFile)) phone.restore(readFileSync(keptFile, 'utf8'))
let isBooted = false
setTimeout(() => { isBooted = true }, BOOT_MS)

/** As an app asks for an address: what the phone calls 10.0.2.2 is where this runs. */
function ask(url: string, proxy: string | undefined): Promise<string> {
  const { hostname, port, pathname, search, host } = new URL(url)
  const to = proxy ? proxy.replace('10.0.2.2', '127.0.0.1').split(':') : null
  return new Promise((resolve, reject) => {
    request({ host: to ? to[0] : hostname.replace('10.0.2.2', '127.0.0.1'), port: to ? to[1] : port || 80, path: to ? url : pathname + search, headers: { host }, timeout: 5_000 }, (answer) => {
      let said = ''
      answer.setEncoding('utf8').on('data', (chunk: string) => { said += chunk }).on('end', () => resolve(`${answer.statusCode} ${said}`))
    }).on('error', reject).on('timeout', () => reject(new Error('no answer'))).end()
  })
}

process.on('SIGTERM', () => process.exit(0))
await serveEmulator(phone, { service: Number(after('-grpc')), bridge }, { isBooted: () => isBooted, onDie: () => process.exit(1) })
