/**
 * The closed network of the walk (apps/web/e2e/walks/installation): one machine, which is a Docker of its own in a container, and the edge of the made-up company (wall.ts) as its only neighbour.
 *
 *   machine 10.20.0.3 ──(a network without a way out)── wall 10.20.0.2, and the company's services at 10.20.0.10 and up
 *
 * The network has no door to outside (`--internal`): what the wall does not answer is answered by nobody. The machine's name service is the wall, and so is its way to everywhere, for packets
 * that have to be sent somewhere before anybody can see them: a witness (witness.py) in the machine's own network writes each new address down that one of them is for.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { newAuthority } from '../../dev/authority.ts'
import { addressOf, ANSWERED, type Asked, COMPANY_NET, hereOf, OUTSIDE, SITE, type Seen } from './names.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
/** Docker in Docker, with the programs for addresses and ways. */
const DOCKER_IMAGE = 'docker:29-dind'
export const WALL = '10.20.0.2'
export const MACHINE = '10.20.0.3'
const [NETWORK, WALL_NAME, MACHINE_NAME, WITNESS_NAME, IMAGES] = ['cowork-walk', 'cowork-walk-wall', 'cowork-walk-machine', 'cowork-walk-witness', 'cowork-walk-images']
/** Where the installation's folder is on the machine. */
export const FOLDER = '/srv/cowork'

function docker(args: string[], o: { input?: string; quiet?: boolean } = {}): string {
  const done = spawnSync('docker', args, { encoding: 'utf8', input: o.input, maxBuffer: 64 * 1024 * 1024 })
  if (done.status !== 0 && !o.quiet) throw new Error(`docker ${args.slice(0, 4).join(' ')}…: ${(done.stderr || done.stdout).trim().slice(-1_500)}`)
  return done.stdout.trim()
}

export interface Done { code: number; out: string }

/** The machine of the walk, its neighbour, and what the neighbour saw. */
export class ClosedNetwork {
  readonly installation: string
  private read = 0

  constructor(readonly state: string, private readonly runnerImage: string) {
    this.installation = join(state, 'cowork')
  }

  get authority(): string {
    return readFileSync(join(this.state, 'authority.pem'), 'utf8')
  }

  /** Puts both up; `isOnlyProxy`: the name service knows nobody but the proxy and the installation. */
  async start(o: { isOnlyProxy?: boolean } = {}): Promise<void> {
    mkdirSync(this.installation, { recursive: true })
    if (!existsSync(join(this.state, 'authority.pem'))) {
      const made = newAuthority('Example company')
      writeFileSync(join(this.state, 'authority.pem'), made.certificate)
      writeFileSync(join(this.state, 'authority.key'), made.key, { mode: 0o600 })
    }
    this.stop()
    docker(['network', 'create', '--internal', '--subnet', COMPANY_NET, NETWORK])
    await this.startWall(o.isOnlyProxy ?? false)
    docker(['volume', 'create', IMAGES])
    const way = `ip route add default via ${WALL} && echo nameserver ${WALL} > /etc/resolv.conf && exec dockerd-entrypoint.sh dockerd --feature containerd-snapshotter=false --host unix:///var/run/docker.sock`
    docker(['run', '-d', '--privileged', '--name', MACHINE_NAME, '--network', NETWORK, '--ip', MACHINE, '--hostname', 'machine', '-v', `${IMAGES}:/var/lib/docker`, '-v', `${this.installation}:${FOLDER}`, '--entrypoint', 'sh', DOCKER_IMAGE, '-c', way])
    docker(['run', '-d', '--name', WITNESS_NAME, '--network', `container:${MACHINE_NAME}`, '--user', '0', '--cap-add', 'NET_RAW', '-v', `${import.meta.dirname}:/walk:ro`, '-v', `${this.state}:/state`, '--no-healthcheck', '--entrypoint', 'python3', this.runnerImage, '-I', '/walk/witness.py', 'eth0', '/state/gateway.jsonl'])
    await until('Docker of the machine', async () => this.on(['docker', 'info', '--format', '{{.ServerVersion}}'], { quiet: true }).code === 0)
    // a network without a way out drops every address that is not its own, so the machine itself leads what is meant for outside to the wall, as a company's gateway would
    for (const name of Object.values(OUTSIDE)) for (const chain of ['PREROUTING', 'OUTPUT']) this.on(['iptables', '-t', 'nat', '-I', chain, '-d', addressOf(name)!, '-j', 'DNAT', '--to-destination', hereOf(name)])
  }

  async startWall(isOnlyProxy: boolean): Promise<void> {
    docker(['rm', '-f', WALL_NAME], { quiet: true })
    rmSync(join(this.state, 'ready'), { force: true })
    docker([
      'run', '-d', '--name', WALL_NAME, '--network', NETWORK, '--ip', WALL, '--user', '0', '--no-healthcheck', '--add-host', `${SITE.app}:${MACHINE}`, '-v', `${ROOT}:/repo:ro`, '-v', `${this.state}:/state`, '-w', '/repo',
      // the made-up GitHub uses Git itself, which in this image otherwise runs in the sandbox of a workspace
      '-e', 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', '-e', 'NODE_EXTRA_CA_CERTS=/state/authority.pem', '-e', 'NEXGILE_ENV=test', '--entrypoint', 'bun', this.runnerImage, 'infra/single-customer/walk/wall.ts', '--state', '/state', '--machine', MACHINE, '--here', WALL, ...(isOnlyProxy ? ['--only-proxy'] : []),
    ])
    const addresses = ANSWERED.map((name) => `ip addr add ${hereOf(name)}/32 dev lo`).join(' && ')
    docker(['run', '--rm', '--network', `container:${WALL_NAME}`, '--cap-add', 'NET_ADMIN', '--entrypoint', 'sh', DOCKER_IMAGE, '-c', addresses])
    await until('the made-up company', async () => {
      if (docker(['inspect', '-f', '{{.State.Running}}', WALL_NAME]) !== 'true') throw new Error(`the made-up company ended:\n${docker(['logs', '--tail', '40', WALL_NAME])}`)
      return existsSync(join(this.state, 'ready'))
    })
  }

  /** Runs a command on the machine. */
  on(command: string[], o: { quiet?: boolean; cwd?: string } = {}): Done {
    const done = spawnSync('docker', ['exec', '-w', o.cwd ?? '/', MACHINE_NAME, ...command], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const out = `${done.stdout}${done.stderr}`.trim()
    if (done.status !== 0 && !o.quiet) throw new Error(`${command.slice(0, 6).join(' ')}… on the machine (${done.status}): ${out.slice(-2_500)}`)
    return { code: done.status ?? -1, out }
  }

  compose = (words: string[], o: { quiet?: boolean } = {}): Done => this.on(['docker', 'compose', ...words], { ...o, cwd: FOLDER })

  /** Brings images to the machine, as somebody would with a disk; those that are there already stay. */
  async bring(images: readonly string[]): Promise<string[]> {
    const idOf = (text: string) => text.trim().split('\n')[0]
    const missing = images.filter((image) => {
      const there = this.on(['docker', 'image', 'inspect', '-f', '{{.Id}}', image], { quiet: true })
      return there.code !== 0 || idOf(there.out) !== this.broughtId(image)
    })
    if (missing.length > 0) {
      await new Promise<void>((done, failed) => {
        const child = spawn('sh', ['-c', `docker save ${missing.map((one) => `'${one}'`).join(' ')} | docker exec -i ${MACHINE_NAME} docker load`], { stdio: ['ignore', 'ignore', 'inherit'] })
        child.on('exit', (code) => (code === 0 ? done() : failed(new Error(`the images did not arrive (${code})`))))
      })
      for (const image of missing) this.remember(image, idOf(this.on(['docker', 'image', 'inspect', '-f', '{{.Id}}', image]).out)!)
    }
    return missing
  }

  // the same image has another id in the two Dockers, so each is remembered with the one that it had here
  private readonly broughtAt = () => join(this.state, 'images.json')
  private brought = (): Record<string, { here: string; there: string }> => (existsSync(this.broughtAt()) ? JSON.parse(readFileSync(this.broughtAt(), 'utf8')) : {})
  private hereId = (image: string) => docker(['image', 'inspect', '-f', '{{.Id}}', image])
  private broughtId(image: string): string | null {
    const kept = this.brought()[image]
    return kept && kept.here === this.hereId(image) ? kept.there : null
  }
  private remember(image: string, there: string): void {
    writeFileSync(this.broughtAt(), JSON.stringify({ ...this.brought(), [image]: { here: this.hereId(image), there } }))
  }

  /** What the gateway saw since the last time. */
  log(): Seen[] {
    const lines = readFileSync(join(this.state, 'gateway.jsonl'), 'utf8').trim().split('\n').filter(Boolean)
    const fresh = lines.slice(this.read)
    this.read = lines.length
    return fresh.map((line) => {
      const one = JSON.parse(line) as Seen
      return one.kind === 'packet' ? { ...one, name: one.to === WALL ? 'name service' : one.to === MACHINE ? SITE.app : ANSWERED.find((name) => hereOf(name) === one.to) ?? null } : one
    })
  }

  /** Somebody asks the installation all the time, until the returned function is called, which gives what they saw. */
  askAllTheTime(): () => Asked[] {
    const file = join(this.state, 'asked.jsonl')
    rmSync(file, { force: true })
    docker(['exec', '-d', WALL_NAME, 'bun', 'infra/single-customer/walk/asker.ts', '/state/asked.jsonl'])
    return () => {
      docker(['exec', WALL_NAME, 'pkill', '-f', 'walk/asker.ts'], { quiet: true })
      return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Asked)
    }
  }

  wallSaid = (): string => docker(['logs', '--tail', '60', WALL_NAME], { quiet: true })

  stop(): void {
    docker(['rm', '-f', WITNESS_NAME, MACHINE_NAME, WALL_NAME], { quiet: true })
    docker(['network', 'rm', NETWORK], { quiet: true })
  }

  /** Also the images and the installation's folder, whose files belong to several users. */
  forget(): void {
    this.stop()
    docker(['volume', 'rm', IMAGES], { quiet: true })
    docker(['run', '--rm', '-v', `${this.state}:/state`, '--entrypoint', 'sh', DOCKER_IMAGE, '-c', 'rm -rf /state/*'], { quiet: true })
  }
}

export async function until(what: string, isSo: () => Promise<boolean>, ms = 120_000, every = 500): Promise<void> {
  const end = Date.now() + ms
  while (!(await isSo())) {
    if (Date.now() > end) throw new Error(`${what}: not within ${ms / 1_000} s`)
    await new Promise((resolve) => setTimeout(resolve, every))
  }
}
