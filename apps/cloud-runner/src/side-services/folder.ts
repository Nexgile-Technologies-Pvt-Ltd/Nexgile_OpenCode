/**
 * The folders of the databases beside a workspace (MCH-6). What is in `shared` is in every command's sandbox, read-only
 * (`SANDBOX_SERVICES_ENV` in `@nexgile/shared/sandbox`): the open ports, the variables, the servers' sockets, and the programs that the
 * image's links `psql`, `mysql` and `redis-cli` lead to. Without a program there the shell finds none, as before there were databases.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { SERVICES_PORTS_FOLDER, SERVICES_PORTS_SOCKET, SERVICES_VARIABLES_FILE } from '@nexgile/shared/sandbox/settings'
import type { SideServiceKind } from '@nexgile/shared/protocol'

/** Not below `/run/nexgile`, which is small. The image's links lead here (infra/Dockerfile.runner). */
export const RUNNER_SERVICES_FOLDER = '/tmp/.nexgile-services'
/** Where the image has the programs (infra/runner/databases/build.sh). */
export const DATABASES_HOME = '/opt/nexgile/databases'
/**
 * What they keep on the workspace's volume: `data`, and `settings` with what somebody chose. The machine of a thread begins with the
 * settings alone (`THREAD_COPY_KEEPS`): files that a running server writes cannot be copied.
 */
export const servicesDataFolder = (dataDir: string): string => posix.join(dataDir, 'side-services')

const PROGRAMS: Readonly<Record<SideServiceKind, readonly string[]>> = {
  postgres: ['psql', 'pg_dump', 'pg_dumpall', 'pg_restore', 'createdb', 'dropdb', 'createuser', 'dropuser', 'pg_isready', 'vacuumdb', 'reindexdb', 'clusterdb', 'pgbench'],
  mysql: ['mysql', 'mysqldump', 'mysqladmin', 'mysqlimport', 'mysqlshow', 'mysqlcheck'],
  redis: ['redis-cli', 'valkey-cli'],
}

export interface ServicesFiles {
  root: string
  /** For the servers and the runner alone: passwords. */
  own: string
  shared: string
  ports: string
  portsSocket: string
  variables: string
  bin: string
  /** The folder of a server's socket. */
  run(name: string): string
}

export function servicesFiles(root: string): ServicesFiles {
  const shared = join(root, 'shared')
  const ports = join(shared, SERVICES_PORTS_FOLDER)
  return {
    root, own: join(root, 'own'), shared, ports, portsSocket: join(ports, SERVICES_PORTS_SOCKET), variables: join(shared, SERVICES_VARIABLES_FILE), bin: join(shared, 'bin'),
    run: name => join(shared, 'run', name),
  }
}

/** Empty, for this start of the runner. Made before the first command: a sandbox that runs already sees what comes into it later. */
export function prepareServicesFolder(files: ServicesFiles): void {
  rmSync(files.root, { recursive: true, force: true })
  mkdirSync(files.own, { recursive: true, mode: 0o700 })
  for (const folder of [files.shared, files.ports, files.bin, join(files.shared, 'run')]) mkdirSync(folder, { recursive: true, mode: 0o755 })
  chmodSync(files.root, 0o700)
}

/** One file for each port on which the commands' bridges listen (`readPorts` in sandbox/bridge-script.ts). */
export function offerPorts(files: ServicesFiles, ports: readonly number[]): void {
  const wanted = new Set(ports.map(String))
  for (const name of readdirSync(files.ports)) if (/^\d+$/.test(name) && !wanted.has(name)) rmSync(join(files.ports, name), { force: true })
  for (const name of wanted) if (!existsSync(join(files.ports, name))) writeFileSync(join(files.ports, name), '')
}

export function writeVariables(files: ServicesFiles, variables: ReadonlyArray<{ name: string; value: string }>): void {
  if (variables.length === 0) return rmSync(files.variables, { force: true })
  writeFileSync(`${files.variables}.next`, JSON.stringify(Object.fromEntries(variables.map(one => [one.name, one.value]))), { mode: 0o644 })
  renameSync(`${files.variables}.next`, files.variables)
}

/**
 * MySQL's programs know no variable for the name of the user, and look for a socket where no host is named. What somebody writes, or has in
 * their own `~/.my.cnf`, wins over this.
 */
const MYSQL_DEFAULTS = '[client]\nuser=app\nhost=127.0.0.1\n'
const mysqlProgram = (program: string, defaults: string): string => `#!/bin/sh
case "\${1:-}" in --defaults-*|--no-defaults|--print-defaults) exec '${program}' "$@" ;; esac
exec '${program}' '--defaults-extra-file=${defaults}' "$@"
`

/** `redis-cli` knows no variable for the port. A port, an address or a socket that somebody writes wins over this. */
const redisProgram = (program: string, port: number): string => `#!/bin/sh
exec '${program}' -p ${port} "$@"
`

/** What `psql` and the others are for the commands: the image's programs for each service that is on, by its port and its version, and nothing for the rest. */
export function offerClients(files: ServicesFiles, home: string, services: Partial<Record<SideServiceKind, { port: number; version: string }>>): void {
  for (const [kind, names] of Object.entries(PROGRAMS) as Array<[SideServiceKind, readonly string[]]>) {
    for (const name of names) {
      const [path, next] = [join(files.bin, name), join(files.bin, `.${name}.next`)]
      rmSync(next, { force: true })
      const service = services[kind]
      if (!service) {
        rmSync(path, { force: true })
        continue
      }
      // What an older PostgreSQL has of its own: a dump of the newest program is not for it
      const own = join(home, 'lib/postgresql', service.version, 'bin', name)
      const program = kind === 'postgres' && existsSync(own) ? own : join(home, 'bin', name)
      if (kind === 'mysql') {
        const defaults = join(files.shared, 'my.cnf')
        writeFileSync(defaults, MYSQL_DEFAULTS, { mode: 0o644 })
        writeFileSync(next, mysqlProgram(program, defaults), { mode: 0o755 })
      } else if (kind === 'redis') writeFileSync(next, redisProgram(program, service.port), { mode: 0o755 })
      else symlinkSync(program, next)
      renameSync(next, path)
    }
  }
}

/** An older image, or a customer's own, may be without them. */
export const databasesInstalled = (home = DATABASES_HOME): boolean => ['lib/postgresql', 'mysql/bin/mysqld', 'libexec/valkey-server', 'bin/psql'].every(name => existsSync(join(home, name)))
