/**
 * MCH-11 (#2336): takes what Docker holds of this machine off it: containers, networks, disks and images with our label.
 *
 * It looks again after each round. Docker finishes what a program asked for just before it ended, so a container can come up after the first look, and it keeps
 * its network and its disk. Docker also names only one of several mistakes: a container that somebody else removed at the same moment hides one that is still there.
 */
import { dockerCall, type DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import { OUTSIDE } from './egress.ts'
import { MACHINE_LABEL } from './machine.ts'

const IMAGES = 'nexgile-machine/runner'
const ROUNDS = 6

export interface OfThisMachine {
  containers: string[]
  networks: string[]
  volumes: string[]
}

export async function ofThisMachine(exec: DockerExec): Promise<OfThisMachine> {
  const list = async (...args: string[]) => linesOf((await dockerCall(exec, [...args, '--filter', `label=${MACHINE_LABEL}`])).stdout)
  return {
    containers: await list('ps', '--all', '--quiet'),
    networks: await list('network', 'ls', '--format', '{{.Name}}'),
    volumes: await list('volume', 'ls', '--quiet'),
  }
}

/** Throws what Docker said last when something is still there after the last round. */
export async function removeOfThisMachine(exec: DockerExec, pause: () => Promise<unknown> = () => Bun.sleep(1_000)): Promise<void> {
  let refused: unknown = null
  for (let round = 1; ; round++) {
    const { containers, networks, volumes } = await ofThisMachine(exec)
    const left = [...containers, ...networks, ...volumes]
    if (left.length === 0) break
    if (round > ROUNDS) throw refused ?? new Error(`Docker did not remove ${left.join(', ')}`)
    if (refused !== null) await pause()
    refused = null
    const call = (args: string[], timeoutMs?: number) => dockerCall(exec, args, { ok: ['not_found'], timeoutMs }).catch((err: unknown) => void (refused ??= err))
    if (containers.length > 0) await call(['rm', '--force', ...containers], 300_000)
    // the one that the gateways share goes last
    for (const network of [...networks.filter((name) => name !== OUTSIDE), ...networks.filter((name) => name === OUTSIDE)]) await call(['network', 'rm', network])
    for (const volume of volumes) await call(['volume', 'rm', volume])
  }
  const images = linesOf((await dockerCall(exec, ['image', 'ls', '--quiet', '--no-trunc', IMAGES])).stdout)
  if (images.length > 0) await exec(['image', 'rm', '--force', ...new Set(images)])
}

const linesOf = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter(Boolean)
