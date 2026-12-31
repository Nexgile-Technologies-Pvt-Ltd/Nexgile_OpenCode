/**
 * The folder of Docker in a workspace (MCH-5). What is in `shared` is in every command's sandbox, read-only
 * (`SANDBOX_DOCKER_ENV` in `@nexgile/shared/sandbox`): the socket, the open ports, and the programs that the image's links
 * `docker` and `docker-compose` lead to. Without a program there the shell finds no `docker` at all.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { DOCKER_PORTS_FOLDER, DOCKER_PORTS_SOCKET, DOCKER_SOCKET_NAME } from '@nexgile/shared/sandbox/settings'

/** Not below `/run/nexgile`, which is small and lets nothing be started. The image's links lead here (infra/Dockerfile.runner). */
export const RUNNER_DOCKER_FOLDER = '/tmp/.nexgile-docker'
/** Where the disk of Docker lies on the workspace's volume: images, containers and volumes, in one file. */
export const dockerDiskFolder = (dataDir: string): string => posix.join(dataDir, 'containers')
/** Where the image has the engine and the programs for the commands. */
export const ENGINE_HOME = '/opt/nexgile/engine'

const PROGRAMS = { docker: 'docker', 'docker-compose': 'cli-plugins/docker-compose' } as const

export interface DockerFiles {
  root: string
  /** For the engine and the runner alone. */
  engine: string
  api: string
  shared: string
  socket: string
  ports: string
  portsSocket: string
  bin: string
}

export function dockerFiles(root: string): DockerFiles {
  const [engine, shared] = [join(root, 'engine'), join(root, 'shared')]
  const ports = join(shared, DOCKER_PORTS_FOLDER)
  return { root, engine, api: join(engine, 'api.sock'), shared, socket: join(shared, DOCKER_SOCKET_NAME), ports, portsSocket: join(ports, DOCKER_PORTS_SOCKET), bin: join(shared, 'bin') }
}

/** Empty, for this start of the runner. Made before the first command: a sandbox that runs already sees what comes into it later. */
export function prepareFolder(files: DockerFiles): void {
  rmSync(files.root, { recursive: true, force: true })
  mkdirSync(files.engine, { recursive: true, mode: 0o700 })
  for (const folder of [files.shared, files.ports, files.bin]) mkdirSync(folder, { recursive: true, mode: 0o755 })
  chmodSync(files.root, 0o700)
}

/** No port is open while the engine does not run. */
export function clearPorts(files: DockerFiles): void {
  for (const name of readdirSync(files.ports)) rmSync(join(files.ports, name), { force: true })
}

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/**
 * What `docker` is for the commands: Docker's own program, a sentence that says why there is none, or nothing (null: "command
 * not found", as before there was Docker in a workspace).
 */
export function offerPrograms(files: DockerFiles, offer: { from: string } | { refuse: string } | null): void {
  for (const [name, program] of Object.entries(PROGRAMS)) {
    const [path, next] = [join(files.bin, name), join(files.bin, `.${name}.next`)]
    if (!offer) {
      rmSync(path, { force: true })
      continue
    }
    rmSync(next, { force: true })
    if ('from' in offer) symlinkSync(join(offer.from, program), next)
    else writeFileSync(next, `#!/bin/sh\necho ${quoted(offer.refuse)} >&2\nexit 125\n`, { mode: 0o755 })
    renameSync(next, path)
  }
}

/** Whether this image has the engine: it has it for x86-64 alone. */
export function engineInstalled(home = ENGINE_HOME): boolean {
  return ['bin/linux', 'bin/nexgile-engine', 'bin/dockerd', 'client/docker'].every(name => existsSync(join(home, name)))
}
