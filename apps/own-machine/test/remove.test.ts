/** MCH-11 (#2336): `nexgile-machine remove` takes everything of this machine that Docker holds, also what comes up while it removes. */
import { expect, test } from 'bun:test'
import type { DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import { ofThisMachine, removeOfThisMachine } from '../src/remove.ts'

const no = (stderr: string) => ({ code: 1, stdout: '', stderr })

/** Docker, as far as the removal needs it: a network and a disk that a container uses stay. */
class MadeUpDocker {
  /** Each container with the network and the disk that it uses. */
  containers = new Map<string, { network: string; volume: string }>()
  networks = new Set<string>()
  volumes = new Set<string>()
  images = ['sha256:runner']
  calls: string[] = []
  before: (call: string) => void = () => {}
  /** A container that Docker refuses to remove this many times. */
  stuck = new Map<string, number>()

  workspace(id: string, container = id): void {
    this.containers.set(container, { network: `egress-${id}`, volume: `ws-${id}` })
    for (const name of ['nexgile-machine', `egress-${id}`]) this.networks.add(name)
    this.volumes.add(`ws-${id}`)
  }

  exec: DockerExec = async (args) => {
    const call = args.join(' ')
    this.calls.push(call)
    this.before(call)
    const ok = (lines: Iterable<string> = []) => ({ code: 0, stdout: `${[...lines].join('\n')}\n`, stderr: '' })
    const [name] = args.slice(-1) as [string]
    const isUsed = (what: 'network' | 'volume') => [...this.containers].find(([, c]) => c[what] === name || (what === 'network' && name === 'nexgile-machine'))
    if (/^(ps|network ls|volume ls) /.test(call)) expect(call).toEndWith(' --filter label=nexgile.machine')
    if (call.startsWith('ps --all')) return ok(this.containers.keys())
    if (call.startsWith('network ls')) return ok(this.networks)
    if (call.startsWith('volume ls')) return ok(this.volumes)
    if (call.startsWith('image ls')) return ok(this.images)
    if (call.startsWith('image rm')) return ok(this.images.splice(0))
    if (call.startsWith('rm --force')) {
      const said = args.slice(2).flatMap((id) => {
        const times = this.stuck.get(id) ?? 0
        if (times > 0) {
          this.stuck.set(id, times - 1)
          return [`Error response from daemon: cannot remove container "${id}": could not kill: tried to kill container, but did not receive an exit event`]
        }
        return this.containers.delete(id) ? [] : [`Error response from daemon: No such container: ${id}`]
      })
      return said.length > 0 ? no(said.join('\n')) : ok()
    }
    if (call.startsWith('network rm')) {
      const user = isUsed('network')
      if (user) return no(`Error response from daemon: error while removing network: network ${name} has active endpoints (name:"${user[0]}")`)
      return this.networks.delete(name) ? ok([name]) : no(`Error response from daemon: network ${name} not found`)
    }
    if (call.startsWith('volume rm')) {
      if (isUsed('volume')) return no(`Error response from daemon: remove ${name}: volume is in use`)
      return this.volumes.delete(name) ? ok([name]) : no(`Error response from daemon: get ${name}: no such volume`)
    }
    throw new Error(`docker ${call}?`)
  }
}

const NOTHING = { containers: [], networks: [], volumes: [] }
const pauses = () => {
  const pause = async () => void pause.times++
  pause.times = 0
  return pause
}

test('takes containers, networks, disks and images; the network that all share goes last', async () => {
  const docker = new MadeUpDocker()
  docker.workspace('a')
  docker.workspace('b')
  const pause = pauses()
  await removeOfThisMachine(docker.exec, pause)
  expect(await ofThisMachine(docker.exec)).toEqual(NOTHING)
  expect(docker.images).toEqual([])
  expect(docker.calls.filter((c) => c.startsWith('network rm')).at(-1)).toBe('network rm nexgile-machine')
  expect(pause.times).toBe(0)
})

test('a container that comes up after the first look goes too, with its network and its disk', async () => {
  const docker = new MadeUpDocker()
  docker.workspace('a')
  docker.before = (call) => {
    if (!call.startsWith('rm --force')) return
    docker.before = () => {}
    docker.workspace('a', 'late')
  }
  const pause = pauses()
  await removeOfThisMachine(docker.exec, pause)
  expect(await ofThisMachine(docker.exec)).toEqual(NOTHING)
  expect(pause.times).toBe(1)
})

test('a container that somebody else removed does not hide one that is still there', async () => {
  const docker = new MadeUpDocker()
  docker.workspace('gone')
  docker.workspace('slow')
  docker.stuck.set('slow', 2)
  docker.before = (call) => void (call.startsWith('rm --force gone') && docker.containers.delete('gone'))
  await removeOfThisMachine(docker.exec, pauses())
  expect(await ofThisMachine(docker.exec)).toEqual(NOTHING)
})

test('what cannot be removed is said, and the images stay for the next try', async () => {
  const docker = new MadeUpDocker()
  docker.workspace('a')
  docker.stuck.set('a', Infinity)
  const pause = pauses()
  await expect(removeOfThisMachine(docker.exec, pause)).rejects.toThrow('could not kill')
  expect(pause.times).toBe(5)
  expect(docker.images).toEqual(['sha256:runner'])
})

test('without Docker it says so at once', async () => {
  const pause = pauses()
  await expect(removeOfThisMachine(async () => no('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?'), pause)).rejects.toThrow('Cannot connect to the Docker daemon')
  expect(pause.times).toBe(0)
})
