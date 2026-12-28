/**
 * The Runtime of a folder in a container of Docker, from the image that runs in production (infra/Dockerfile.agent-runtime). In development
 * the Runtime listens on 127.0.0.1 alone, and so do the database of `dev` and the business systems that somebody tries on their machine.
 *
 * On Linux the container has the network of the machine, so 127.0.0.1 is the same inside and outside. Docker Desktop and its like run the
 * containers in a machine of their own. There, a small program in the container carries the connections: from the published port to the
 * Runtime, and from each port of 127.0.0.1 that the settings name to the same port of the machine outside.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Option, Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { VERSION } from '../version.ts'
import { containerOf } from './database.ts'
import type { Docker } from './docker.ts'
import type { Place } from './place.ts'
import type { Launcher } from './program.ts'
import { WORKER_KEY } from './settings.ts'

export const IMAGE_OPTIONS: Record<string, Option> = {
  image: { value: '<name>', says: 'The Runtime as an image of Docker. Without it: NEXGILE_DEV_IMAGE, or the published one of this version.' },
}
export const IMAGE_VARIABLE = 'NEXGILE_DEV_IMAGE'
const PUBLISHED = `ghcr.io/nexgile-technologies-pvt-ltd/agent-runtime:${VERSION}`

export function imageOf(given: string | undefined, { env }: Surroundings): string {
  const image = given ?? (env[IMAGE_VARIABLE] || PUBLISHED)
  // Docker would read it as an option
  if (!/^[a-z0-9][\w.:/@-]*$/i.test(image)) throw wrongUse('--image takes the name of an image, such as nexgile/agent-runtime:dev.')
  return image
}

const HOME = '/nexgile-dev'
/** A file of this machine has the same path below it: whoever reads it in a message knows which one is meant. */
const FILES = '/nexgile-files'
const insideOf = (path: string): string => `${FILES}/${path.replaceAll('\\', '/').replace(/^\/+|^([a-z]):\//i, (_, drive?: string) => (drive === undefined ? '' : `${drive}/`))}`
/** The machine around the container, as Docker Desktop calls it. */
const OUTSIDE = 'host.docker.internal'
/** What a program gets from a shell so that it reaches the outside. */
const PROXIES = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY'].flatMap((name) => [name, name.toLowerCase()])
const CERTIFICATES = 'NODE_EXTRA_CA_CERTS'

type Group = Record<string, unknown>
const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)

function* groupsIn(value: unknown): Generator<Group> {
  if (isGroup(value)) yield value
  if (typeof value === 'object' && value !== null) for (const one of Object.values(value)) yield* groupsIn(one)
}

/** The variables that the settings name with `{ env: NAME }`. */
export const variablesIn = (settings: unknown): string[] => [...new Set([...groupsIn(settings)].flatMap((group) => (Object.keys(group).length === 1 && typeof group.env === 'string' ? [group.env] : [])))]

const PORTS: Record<string, number> = { 'http:': 80, 'https:': 443, 'postgres:': 5432, 'postgresql:': 5432 }
const DATABASE_PORTS: Record<string, number> = { sqlserver: 1433, oracle: 1521, mysql: 3306, mariadb: 3306 }
const isHere = (host: string): boolean => /^(?:127\.\d+\.\d+\.\d+|localhost|\[?::1\]?)$/i.test(host)

/** The ports of 127.0.0.1 that somebody else than the Runtime answers. `own` is that of the Runtime. */
export function portsHere(settings: unknown, values: readonly (string | undefined)[], own: number): number[] {
  const ports = new Set<number>()
  const look = (text: unknown) => {
    if (typeof text !== 'string' || !URL.canParse(text)) return
    const { hostname, port, protocol } = new URL(text)
    const at = port === '' ? PORTS[protocol] : Number(port)
    if (isHere(hostname) && at !== undefined) ports.add(at)
  }
  for (const group of groupsIn(settings)) {
    for (const value of Object.values(group)) (Array.isArray(value) ? value : [value]).forEach(look)
    // a database has its host and its port apart
    const { host, port, system } = group
    if (typeof host === 'string' && isHere(host)) ports.add(typeof port === 'number' ? port : (DATABASE_PORTS[String(system)] ?? 5432))
  }
  values.forEach(look)
  ports.delete(own)
  return [...ports].sort((a, b) => a - b)
}

/** Runs beside the Runtime in its container. Each entry: listen there, and carry each connection to there. */
const carrying = (ways: ReadonlyArray<readonly [from: string, port: number, to: string, at: number]>): string => `
const { connect, createServer } = require('node:net')
for (const [from, port, to, at] of ${JSON.stringify(ways)}) {
  createServer({ allowHalfOpen: true }, (one) => {
    const other = connect({ host: to, port: at, allowHalfOpen: true })
    for (const [a, b] of [[one, other], [other, one]]) a.on('error', () => b.destroy()).on('close', () => b.destroy()).pipe(b)
  }).on('error', (err) => (console.error(String(err)), process.kill(1))).listen(port, from)
}`
const BESIDE = 'bun --no-env-file --config=/app/program.toml -e "$1" & shift; exec nexgile-agent-runtime "$@"'

/** Where a container finds Docker, and where the service that makes boxes answers inside of its own. */
const SOCKET = '/var/run/docker.sock'
const BOXES_PORT = 4160

/** Docker reads its mounts as a line of a table. */
const quoted = (field: string): string => `"${field.replaceAll('"', '""')}"`

/** How the containers reach 127.0.0.1 of this machine. */
type Network = 'shared' | 'carried'

export function imageLauncher(image: string, docker: () => Docker, place: Place, around: Surroundings): Launcher {
  const files = new Map<string, string>()
  const seen = (path: string): string => {
    files.set(path, insideOf(path))
    return files.get(path)!
  }
  const certificates = around.env[CERTIFICATES]
  let ready: Promise<Network> | null = null
  const prepare = async (): Promise<Network> => {
    const { exit, out } = await docker().ask(['info', '--format', '{{.OperatingSystem}}\n{{.SecurityOptions}}'])
    const [system = '', security = ''] = exit === 0 ? out.split('\n') : []
    if (/\brootless\b/.test(security)) throw new CommandError(EXIT.problem, 'no_docker', 'Docker runs without the rights of root here, and its containers do not reach 127.0.0.1 of this machine. Start the Runtime as a program: --program apps/agent-runtime/src/main.ts in a copy of its repository.')
    await docker().need(image, 'Name another one with --image, or start the Runtime as a program with --program')
    return process.platform === 'linux' && !/docker desktop/i.test(system) ? 'shared' : 'carried'
  }

  return {
    says: `the image ${image}, container ${containerOf(place, 'runtime')}`,
    missing: ['no_docker', 'There is no Docker on this machine any more.'],
    seen,
    words: (text) => [...files].reduce((all, [path, inside]) => all.replaceAll(inside, path), text),
    async command(what, settingsFile, text, env, more = []) {
      const network = await (ready ??= prepare())
      const settings: unknown = JSON.parse(text)
      const port = Number(new URL((settings as { address: string }).address).port)
      const variables = [...new Set([...Object.keys(env), ...variablesIn(settings), ...PROXIES])]
      const name = containerOf(place, what === 'check' ? 'check' : 'runtime')
      const authority = certificates ? seen(resolve(around.cwd, certificates)) : null
      const mounts = [[place.root, HOME, ''], ...[...files].filter(([path]) => existsSync(path)).map(([path, inside]) => [path, inside, ',readonly'])]
      const own = [what, '--settings', `${HOME}/${settingsFile}`, ...more]
      const all = { ...around.env, ...env }
      const outside = portsHere(settings, variables.map((variable) => all[variable]), port)
      // a port in the container that nobody means
      let door = 4150
      while (door === port || outside.includes(door)) door++
      await docker().remove(name)
      return {
        file: 'docker',
        env: all,
        args: [
          'run', '--rm', '--interactive', '--pull', 'never', '--name', name, ...docker().labels, '--no-healthcheck', '--workdir', HOME,
          // the files of the folder belong to whoever works in it, and what the Runtime writes there too
          ...(process.getuid ? ['--user', `${process.getuid()}:${process.getgid!()}`] : []),
          ...mounts.flatMap(([from, to, more]) => ['--mount', `type=bind,${quoted(`src=${from}`)},${quoted(`dst=${to}`)}${more}`]),
          // the names alone: arguments are seen by everybody on this machine
          ...variables.filter((variable) => all[variable] !== undefined).flatMap((variable) => ['--env', variable]),
          ...(authority === null ? [] : ['--env', `${CERTIFICATES}=${authority}`]),
          ...(network === 'shared'
            // on a system with SELinux, a container sees no file of a home otherwise
            ? ['--network', 'host', '--security-opt', 'label=disable', image, ...own]
            : [
                ...(what === 'run' || (what === 'test' && WORKER_KEY in env) ? ['--publish', `127.0.0.1:${port}:${door}`] : []),
                '--entrypoint', 'sh', image, '-c', BESIDE, 'sh',
                carrying([['0.0.0.0', door, '127.0.0.1', port], ...outside.map((at) => ['127.0.0.1', at, OUTSIDE, at] as const)]), ...own,
              ]),
        ],
      }
    },
    async boxes(settingsFile, port, address, env) {
      const network = await (ready ??= prepare())
      const name = containerOf(place, 'boxes')
      await docker().remove(name)
      // where Docker has a machine of its own, its socket is there, and the containers find it at the usual place
      const socket = network === 'shared' && address.startsWith('unix://') ? address.slice('unix://'.length) : SOCKET
      const settings = '/etc/nexgile-agents/boxes.yaml'
      return {
        file: 'docker',
        env: { ...around.env, ...env },
        // whoever reaches Docker is an administrator of this machine, so it is a container of its own, and the Runtime is not that
        args: [
          'run', '--rm', '--interactive', '--pull', 'never', '--name', name, ...docker().labels, '--no-healthcheck',
          '--user', 'root', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--security-opt', 'label=disable',
          '--mount', `type=bind,${quoted(`src=${socket}`)},dst=${SOCKET}`, '--mount', `type=bind,${quoted(`src=${place.path(settingsFile)}`)},dst=${settings},readonly`,
          ...Object.keys(env).flatMap((variable) => ['--env', variable]), '--publish', `127.0.0.1:${port}:${BOXES_PORT}`,
          image, 'boxes', 'serve', '--settings', settings,
        ],
        listen: `0.0.0.0:${BOXES_PORT}`,
        socket: `unix://${SOCKET}`,
      }
    },
    after: () => docker().remove(containerOf(place, 'runtime')),
  }
}
