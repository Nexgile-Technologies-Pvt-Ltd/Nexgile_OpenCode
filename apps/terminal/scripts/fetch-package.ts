/**
 * An npm package as `bun.lock` names it, for a system that this computer is not: `bun install` fetches only the parts of its own system.
 * The file is compared with the checksum of the lock, so that a build for another system holds what a build on that system holds.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Locked {
  version: string
  integrity: string
}

export function lockedPackage(lock: string, name: string): Locked {
  const line = lock.split('\n').find((one) => one.startsWith(`    ${JSON.stringify(name)}: [`))
  const version = line && /^\s+"[^"]+": \["(?:@[^/"]+\/)?[^@"]+@([^"]+)"/.exec(line)?.[1]
  const integrity = line && /"(sha512-[A-Za-z0-9+/=]+)"\],?\s*$/.exec(line)?.[1]
  if (!version || !integrity) throw new Error(`${name} is not in bun.lock`)
  return { version, integrity }
}

export async function fetchPackage(root: string, name: string, to: string): Promise<void> {
  const { version, integrity } = lockedPackage(readFileSync(join(root, 'bun.lock'), 'utf8'), name)
  const registry = (process.env.npm_config_registry || 'https://registry.npmjs.org').replace(/\/+$/, '')
  const url = `${registry}/${name}/-/${name.split('/').pop()}-${version}.tgz`
  console.log(`  ${name} ${version}`)
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`)
  const bytes = Buffer.from(await answer.arrayBuffer())
  if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== integrity) throw new Error(`${url} is not the file that bun.lock names`)
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  const packed = join(to, '.packed.tgz')
  writeFileSync(packed, bytes)
  const unpacked = Bun.spawnSync(['tar', '-xzf', '.packed.tgz', '--strip-components=1'], { cwd: to, stderr: 'inherit' })
  if (unpacked.exitCode !== 0) throw new Error(`${name} could not be unpacked`)
  rmSync(packed)
}
