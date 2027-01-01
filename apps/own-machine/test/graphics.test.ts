/** MCH-10 (#2335): which graphics cards the program finds, how it tries them, and that each workspace has one for itself. With a made-up Docker. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MachineFacts } from '@nexgile/platform-client/schemas/own-machines'
import type { DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import { Cards, cardsAmong, cardsFrom, factOf, nvidiaCardsFrom, type CardsOptions } from '../src/graphics.ts'
import { Refusal } from '../src/refusal.ts'

const dir = mkdtempSync(join(tmpdir(), 'cards-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const RTX = '0, GPU-aa11, NVIDIA RTX 6000 Ada Generation, 49140'
const A100 = '1, GPU-bb22, NVIDIA A100, 40960'
const TWO = ['nvidia.com/gpu=0', 'nvidia.com/gpu=1', 'nvidia.com/gpu=GPU-aa11', 'nvidia.com/gpu=GPU-bb22', 'nvidia.com/gpu=all']

describe('what the machine has', () => {
  test('as nvidia-smi says it', () => {
    expect(nvidiaCardsFrom(`${RTX}\n${A100}\n`)).toEqual([
      { index: '0', uuid: 'GPU-aa11', name: 'NVIDIA RTX 6000 Ada Generation', memoryMiB: 49_140 },
      { index: '1', uuid: 'GPU-bb22', name: 'NVIDIA A100', memoryMiB: 40_960 },
    ])
    expect(nvidiaCardsFrom('NVIDIA-SMI has failed because it could not communicate with the driver.')).toEqual([])
    // one that has the memory of the computer
    expect(nvidiaCardsFrom('0, GPU-cc33, NVIDIA GH200, 120GB, [N/A]')).toEqual([{ index: '0', uuid: 'GPU-cc33', name: 'NVIDIA GH200, 120GB', memoryMiB: 0 }])
  })

  test('each card once, though Docker has several names for it', () => {
    expect(cardsAmong(TWO)).toEqual(['nvidia.com/gpu=0', 'nvidia.com/gpu=1'])
    expect(cardsAmong(['nvidia.com/gpu=10', 'nvidia.com/gpu=9', 'nvidia.com/gpu=0:1', 'nvidia.com/gpu=MIG-1', 'nvidia.com/gpu=all'])).toEqual(['nvidia.com/gpu=0:1', 'nvidia.com/gpu=9', 'nvidia.com/gpu=10'])
    expect(cardsAmong(['nvidia.com/gpu=GPU-aa11', 'nvidia.com/gpu=all'])).toEqual(['nvidia.com/gpu=GPU-aa11'])
    expect(cardsAmong(['nvidia.com/gpu=all'])).toEqual(['nvidia.com/gpu=all'])
    expect(cardsAmong(['amd.com/gpu=0', 'amd.com/gpu=all', 'nvidia.com/gpu=0', 'acme.test/camera=0', 'nvidia.com/gds=0'])).toEqual(['amd.com/gpu=0', 'nvidia.com/gpu=0'])
    expect(cardsAmong([])).toEqual([])
  })

  test('with its name and its memory, or what its administrator writes', () => {
    const nvidia = nvidiaCardsFrom(`${RTX}\n${A100}`)
    const said = (settings: Parameters<typeof cardsFrom>[0], devices = TWO) => cardsFrom(settings, devices, nvidia).map(({ device, name, memoryMiB }) => [device, name, memoryMiB])
    expect(said({})).toEqual([['nvidia.com/gpu=0', 'NVIDIA RTX 6000 Ada Generation', 49_140], ['nvidia.com/gpu=1', 'NVIDIA A100', 40_960]])
    expect(said({ devices: ['nvidia.com/gpu=GPU-bb22'] })).toEqual([['nvidia.com/gpu=GPU-bb22', 'NVIDIA A100', 40_960]])
    expect(said({ devices: [] })).toEqual([])
    expect(said({ devices: [{ device: 'acme.test/card=x', name: 'Acme One', memoryGiB: 8 }] }, ['acme.test/card=x'])).toEqual([['acme.test/card=x', 'Acme One', 8_192]])
    // a part of a card: how much of the memory it has nobody says here
    expect(said({}, ['nvidia.com/gpu=1:0'])).toEqual([['nvidia.com/gpu=1:0', 'NVIDIA A100', 0]])
    expect(said({}, ['amd.com/gpu=0', 'nvidia.com/gpu=0'])).toEqual([['amd.com/gpu=0', 'AMD graphics card', 0], ['nvidia.com/gpu=0', 'NVIDIA RTX 6000 Ada Generation', 49_140]])
  })

  test('a card that Docker does not know is shown with what is missing, and so is a wrong name in the settings', () => {
    const [card] = cardsFrom({}, [], nvidiaCardsFrom(RTX))
    expect(card).toMatchObject({ device: null, name: 'NVIDIA RTX 6000 Ada Generation', memoryMiB: 49_140 })
    expect(card!.problem).toContain('NVIDIA Container Toolkit')
    expect(cardsFrom({ devices: ['nvidia.com/gpu=7'] }, TWO, [])[0]!.problem).toContain('Docker does not know "nvidia.com/gpu=7"')
    // never more than the platform takes, and nothing that it refuses
    const many = cardsFrom({}, Array.from({ length: 40 }, (_, i) => `nvidia.com/gpu=${i}`), nvidiaCardsFrom(`0, GPU-1, ${'x'.repeat(200)}, 1`)).map(factOf)
    expect(MachineFacts.shape.graphicsCards.parse(many)).toEqual(many)
  })
})

/** Docker, as far as the cards need it. */
class MadeUpDocker {
  calls: string[][] = []
  devices = [...TWO]
  containers = new Map<string, { device: string; workspace: string; state: string }>()
  volumes = new Map<string, { labels: string[]; isFull: boolean }>()
  images = new Map([['acme/cuda:13', 'sha256:cuda13']])
  /** What a container that has the device finds of it, by the groups that it is in. */
  tried: (device: string, groups: string[]) => { code: number; stdout?: string; stderr?: string } = () => ({ code: 0, stdout: 'yes /dev/nvidia0\nyes /dev/nvidiactl\n' })
  inside = ''
  exec: DockerExec = async (args) => {
    this.calls.push([...args])
    const answer = (stdout = '', code = 0, stderr = '') => ({ code, stdout, stderr })
    const after = (name: string) => args.flatMap((a, i) => (args[i - 1] === name ? [a] : []))
    const last = args.at(-1)!
    switch (args.slice(0, 2).join(' ')) {
      case 'info --format':
        return answer(JSON.stringify({ DiscoveredDevices: this.devices.map((ID) => ({ Source: 'cdi', ID })) }))
      case 'run --rm': {
        if (args.includes('nvidia-smi')) return answer(this.inside)
        const [device] = after('--device')
        if (device) {
          const r = this.tried(device, after('--group-add'))
          return answer(r.stdout, r.code, r.stderr)
        }
        const volume = this.volumes.get(/source=([^,]+)/.exec(after('--mount')[0]!)![1]!)
        return answer('', volume?.isFull ? 0 : 1)
      }
      case 'image inspect':
        return this.images.has(last) ? answer(this.images.get(last)) : answer('', 1, `Error: No such image: ${last}`)
      case 'pull --quiet':
        return answer('', 1, `Error response from daemon: pull access denied for ${last}`)
      case 'volume inspect':
        return this.volumes.has(last) ? answer(last) : answer('', 1, 'no such volume')
      case 'volume create':
        this.volumes.set(last, { labels: after('--label'), isFull: false })
        return answer(last)
      case 'volume rm':
        if ([...this.containers.values()].some((c) => c.state === `uses ${last}`)) return answer('', 1, 'volume is in use')
        return this.volumes.delete(last) ? answer(last) : answer('', 1, 'no such volume')
      case 'volume ls':
        return answer([...this.volumes].filter(([, v]) => after('--filter').every((f) => v.labels.includes(f.replace('label=', '')))).map(([name]) => name).join('\n'))
      case 'container create': {
        const [volume, folder] = after('--volume')[0]!.split(':')
        this.volumes.get(volume!)!.isFull = folder === '/usr/local/cuda'
        return answer('0123abcd\n')
      }
      case 'container rm':
        return answer()
      case 'container ls':
        return answer([...this.containers].map(([ref, c]) => [c.device, c.workspace, ref, c.state].join('\t')).join('\n'))
    }
    throw new Error(`docker ${args.join(' ')}`)
  }
}

describe('a card for each workspace', () => {
  let docker: MadeUpDocker
  let image: string | null
  let nvidia: string
  let folder: string
  const cardsOf = (settings: Partial<CardsOptions['settings']> = {}, o: Partial<CardsOptions> = {}) =>
    new Cards({ exec: docker.exec, settings: { folder, isolation: 'container', graphics: {}, ...settings }, confinement: { dockerArgs: ['--read-only'], runtime: [] } as unknown as CardsOptions['confinement'], labels: { 'nexgile.machine': 'm1' }, image: () => image, nvidia: async () => nvidiaCardsFrom(nvidia), log: { info() {}, warn() {} }, ...o })
  const problems = (cards: Cards) => cards.facts.map((c) => c.problem)
  /** Makes the container of a workspace as the provider does. */
  const make = (cards: Cards, workspaceId: string, resourceClass = 'gpu', takes = 1) =>
    cards.withCard({ resourceClass, workspaceId, runnerInstanceId: `${workspaceId}-1` }, async () => {
      const args = cards.beside(`${workspaceId}-1`)
      await Bun.sleep(takes)
      const device = args[args.indexOf('--device') + 1]
      if (device) docker.containers.set(`c-${workspaceId}`, { device, workspace: workspaceId, state: 'running' })
      return args
    })

  beforeEach(() => {
    docker = new MadeUpDocker()
    image = 'sha256:runner'
    nvidia = `${RTX}\n${A100}`
    folder = mkdtempSync(join(dir, 'm-'))
  })

  test('counts once a container that is confined as a workspace had it', async () => {
    const cards = cardsOf()
    await cards.look()
    expect(cards.facts).toEqual([{ name: 'NVIDIA RTX 6000 Ada Generation', memoryMiB: 49_140, problem: null }, { name: 'NVIDIA A100', memoryMiB: 40_960, problem: null }])
    const tries = docker.calls.filter((c) => c[0] === 'run')
    expect(tries).toHaveLength(2)
    expect(tries[0]).toEqual(expect.arrayContaining(['--read-only', '--network', 'none', '--device', 'nvidia.com/gpu=0', image!]))
    // what is known is not asked again, and what another image can do is
    await cards.look()
    expect(docker.calls.filter((c) => c[0] === 'run')).toHaveLength(2)
    image = 'sha256:next'
    expect(cards.isStale).toBe(true)
    await cards.look()
    expect(cards.isStale).toBe(false)
    expect(docker.calls.filter((c) => c[0] === 'run')).toHaveLength(4)
  })

  test('one that does not work says why, and is tried again', async () => {
    const cards = cardsOf()
    docker.tried = (device) => (device.endsWith('0') ? { code: 125, stderr: 'docker: Error response from daemon: failed to create task\nnvidia-container-cli: initialization error: nvml error: driver not loaded' } : { code: 0, stdout: '' })
    await cards.look()
    expect(problems(cards)).toEqual(['A container with it does not start: nvidia-container-cli: initialization error: nvml error: driver not loaded', 'A container with it has nothing of it in /dev.'])
    await expect(make(cards, 'w1')).rejects.toThrow('no graphics card that is ready')
    docker.tried = new MadeUpDocker().tried
    await cards.look()
    expect(problems(cards)).toEqual([null, null])
    // its driver was taken out
    docker.devices = ['nvidia.com/gpu=1']
    nvidia = A100
    await cards.look()
    expect(cards.facts.map((c) => c.name)).toEqual(['NVIDIA A100'])
  })

  test('devices of a group are opened with that group, and those of root are not', async () => {
    docker.devices = ['amd.com/gpu=0']
    nvidia = ''
    docker.tried = (_, groups) => ({ code: 0, stdout: groups.includes('992') ? 'yes /dev/kfd\nyes /dev/dri/renderD128\n' : 'no 992 /dev/kfd\nno 992 /dev/dri/renderD128\nno 44 /dev/dri/card1\n' })
    const cards = cardsOf()
    await cards.look()
    expect(problems(cards)).toEqual([null])
    expect(await make(cards, 'w1')).toEqual(['--device', 'amd.com/gpu=0', '--label', 'nexgile.graphics=amd.com/gpu=0', '--group-add', '992'])
    docker.tried = () => ({ code: 0, stdout: 'yes /dev/nvidiactl\nno 0 /dev/nvidia0\n' })
    const others = cardsOf()
    await others.look()
    expect(problems(others)[0]).toContain('Only root of this machine may open /dev/nvidia0')
  })

  test('before there is an image, and with a kernel of its own for each workspace, there is none', async () => {
    image = null
    const early = cardsOf({ graphics: { libraries: { image: 'acme/cuda:13', folder: '/usr/local/cuda' } } })
    await early.look()
    expect(problems(early)).toEqual(['The image of the workspaces is not here yet.', 'The image of the workspaces is not here yet.'])
    image = 'sha256:runner'
    const microvm = cardsOf({ isolation: 'microvm' })
    await microvm.look()
    expect(problems(microvm)[0]).toContain('"isolation": "microvm"')
  })

  test('a program in a container asks one that has the cards what they are', async () => {
    nvidia = ''
    docker.inside = `${RTX}\n${A100}\n`
    const cards = cardsOf()
    await cards.look()
    expect(cards.facts.map((c) => c.name)).toEqual(['NVIDIA RTX 6000 Ada Generation', 'NVIDIA A100'])
    expect(docker.calls.find((c) => c.includes('nvidia-smi'))).toContain('nvidia.com/gpu=all')
  })

  test('two that come at the same moment get two cards, and the third none', async () => {
    const cards = cardsOf()
    await cards.look()
    const made = await Promise.allSettled(['w1', 'w2', 'w3'].map((w) => make(cards, w, 'gpu', 20)))
    expect(made.map((m) => m.status)).toEqual(['fulfilled', 'fulfilled', 'rejected'])
    expect([...docker.containers.values()].map((c) => c.device).sort()).toEqual(['nvidia.com/gpu=0', 'nvidia.com/gpu=1'])
    expect((made[2] as PromiseRejectedResult).reason).toBeInstanceOf(Refusal)
    // one that needs none comes though every card is taken, and knows of none
    expect(await make(cards, 'w4', 'large')).toEqual([])
    // one that ended gives its card back
    docker.containers.get('c-w1')!.state = 'exited'
    expect(await make(cards, 'w3')).toContain('nvidia.com/gpu=0')
  })

  test('a new start of the program knows who has which', async () => {
    docker.containers.set('c-w1', { device: 'nvidia.com/gpu=0', workspace: 'w1', state: 'running' })
    const cards = cardsOf()
    await cards.look()
    expect(await make(cards, 'w2')).toContain('nvidia.com/gpu=1')
    // the container of before is still there while the next one of the same workspace is made
    expect(await make(cards, 'w1')).toContain('nvidia.com/gpu=0')
    for (const state of ['created', 'paused', 'restarting', 'removing']) {
      docker.containers.set('c-w1', { device: 'nvidia.com/gpu=0', workspace: 'w1', state })
      expect([state, await make(cards, 'w3').then(() => 'made', (e: Error) => e.message)]).toEqual([state, 'every graphics card of this machine has a workspace'])
    }
  })

  test('a container that ended starts again only while its card is free', async () => {
    const cards = cardsOf()
    await cards.look()
    docker.containers.set('c-w1', { device: 'nvidia.com/gpu=0', workspace: 'w1', state: 'exited' })
    let started = 0
    const start = (ref: string) => cards.startWithCard(ref, async () => void started++)
    await start('c-w1')
    expect(started).toBe(1)
    docker.containers.set('c-w2', { device: 'nvidia.com/gpu=0', workspace: 'w2', state: 'running' })
    await expect(start('c-w1')).rejects.toThrow('has another one now')
    await start('c-w2')
    await start('without-a-card')
    expect(started).toBe(3)
  })

  test('a container that could not be made leaves nothing behind', async () => {
    const cards = cardsOf()
    await cards.look()
    await expect(cards.withCard({ resourceClass: 'gpu', workspaceId: 'w1', runnerInstanceId: 'i1' }, () => Promise.reject(new Error('no space')))).rejects.toThrow('no space')
    await Bun.sleep(1)
    expect(cards.beside('i1')).toEqual([])
    expect(await make(cards, 'w2')).toContain('nvidia.com/gpu=0')
  })

  describe('with more libraries', () => {
    const graphics = { libraries: { image: 'acme/cuda:13', folder: '/usr/local/cuda' } }

    test('they are copied once, and lie read-only in each workspace with a card', async () => {
      const cards = cardsOf({ graphics })
      await cards.look()
      expect(problems(cards)).toEqual([null, null])
      const [volume] = [...docker.volumes.keys()]
      expect(await make(cards, 'w1')).toEqual(['--device', 'nvidia.com/gpu=0', '--label', 'nexgile.graphics=nvidia.com/gpu=0', '--mount', `type=volume,source=${volume},target=/opt/graphics,readonly`])
      await cards.look()
      await cardsOf({ graphics }).look()
      expect(docker.calls.filter((c) => c.join(' ').startsWith('container create'))).toHaveLength(1)
    })

    test('a program that was stopped in the middle begins again', async () => {
      const cards = cardsOf({ graphics })
      await cards.look()
      const [volume] = [...docker.volumes.keys()]
      rmSync(join(folder, 'graphics', volume!))
      await cardsOf({ graphics }).look()
      expect(docker.calls.filter((c) => c.join(' ') === `volume rm --force ${volume}`)).toHaveLength(2)
      expect(existsSync(join(folder, 'graphics', volume!))).toBe(true)
    })

    test('another image comes in their place once no workspace has the old ones', async () => {
      await cardsOf({ graphics }).look()
      const [old] = [...docker.volumes.keys()]
      docker.containers.set('c-w1', { device: 'x', workspace: 'w1', state: `uses ${old}` })
      docker.images.set('acme/cuda:13', 'sha256:cuda14')
      docker.volumes.set('of-somebody-else', { labels: ['nexgile.graphics-libraries=1', 'nexgile.machine=m2'], isFull: true })
      const cards = cardsOf({ graphics })
      await cards.look()
      expect(problems(cards)).toEqual([null, null])
      expect(docker.volumes.size).toBe(3)
      docker.containers.clear()
      await cards.look()
      expect([...docker.volumes.keys()].includes(old!)).toBe(false)
      expect(docker.volumes.has('of-somebody-else')).toBe(true)
      expect(readdirSync(join(folder, 'graphics'))).toHaveLength(1)
    })

    test('without them no workspace gets a card, and the page says what is wrong', async () => {
      const nothing = cardsOf({ graphics: { libraries: { image: 'acme/cuda:13', folder: '/opt/none' } } })
      await nothing.look()
      expect(problems(nothing)[0]).toContain('the image acme/cuda:13 has nothing in /opt/none')
      const unknown = cardsOf({ graphics: { libraries: { image: 'acme/private:1', folder: '/x' } } })
      await unknown.look()
      expect(problems(unknown)[0]).toContain('pull access denied')
      await expect(make(unknown, 'w1')).rejects.toThrow('no graphics card that is ready')
      // "check" never fetches
      const looked = cardsOf({ graphics }, { canFetch: false })
      await looked.look()
      expect(problems(looked)[0]).toContain('the program fetches them when it runs')
      expect(docker.volumes.size).toBe(1)
    })
  })
})
