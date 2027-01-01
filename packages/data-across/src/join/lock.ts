/**
 * The walls of the closed process, which stand before its first row. DuckDB has walls of its own: no files, no extensions, no way to the outside, no settings that change. Its makers say that
 * these alone are not enough (https://duckdb.org/docs/2.0/operations_manual/securing_duckdb/overview), so on Linux the system holds the process too: it can open nothing any more, no file, no
 * connection and no pipe to another program, and not a byte of it gets onto a disk, also not when it breaks.
 */
import { dlopen, FFIType, ptr } from 'bun:ffi'
import type { DuckDBConnection } from '@duckdb/node-api'

/** What is settled when DuckDB begins, in this order. Nothing of it can be changed back. */
export const CLOSED: Readonly<Record<string, string>> = {
  autoload_known_extensions: 'false',
  autoinstall_known_extensions: 'false',
  allow_community_extensions: 'false',
  allow_persistent_secrets: 'false',
  // what does not fit into the memory is too much, and never goes to a disk
  temp_directory: '',
  max_temp_directory_size: '0KB',
  enable_external_access: 'false',
}

/** By the clock of UTC, whatever the clock of the machine is. Then nothing can be settled any more, but the zone of a question (`inZone`), which is no way to anywhere. */
export async function lock(connection: DuckDBConnection): Promise<void> {
  await connection.run("set global TimeZone = 'UTC'")
  await connection.run("set global disabled_filesystems = 'LocalFileSystem'")
  await connection.run("set global allowed_configs = ['TimeZone']")
  await connection.run('set global lock_configuration = true')
}
/** Of the question that comes in, for all connections to these tables. */
export const inZone = (connection: DuckDBConnection, zone: string): Promise<unknown> => connection.run(`set global TimeZone = '${zone.replaceAll("'", "''")}'`)

/** The same numbers on every processor that we run on (`man 2 setrlimit`, `man 2 prctl`). */
const SYSTEMS: Partial<Record<NodeJS.Platform, { libraries: string[]; files: number | null; writes: number; dumps: number }>> = {
  linux: { libraries: ['libc.so.6', `libc.musl-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}.so.1`], files: 7, writes: 1, dumps: 4 },
  // whoever may open nothing cannot wait for a pipe there
  darwin: { libraries: ['libSystem.B.dylib'], files: null, writes: 1, dumps: 4 },
}
const [PR_SET_DUMPABLE, PR_SET_NO_NEW_PRIVS] = [4, 38]

/** What has to stand on a system beside the walls of DuckDB. */
export const WALLS: Partial<Record<NodeJS.Platform, readonly string[]>> = { linux: ['writes', 'dumps', 'files', 'memory'], darwin: ['writes', 'dumps'] }

/** Gives up what this process never needs again, and says what that was. What is open stays open: the two lines to the one who started it. */
export function giveUp(): string[] {
  const system = SYSTEMS[process.platform]
  if (!system) return []
  for (const library of system.libraries) {
    try {
      const { symbols } = dlopen(library, { setrlimit: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 } })
      const none = new BigUint64Array([0n, 0n])
      const given = (['writes', 'dumps', 'files'] as const).filter((what) => system[what] !== null && symbols.setrlimit(system[what], ptr(none)) === 0)
      return process.platform === 'linux' && hides(library) ? [...given, 'memory'] : given
    } catch {
      // the library has another name there
    }
  }
  return []
}

/** Its memory is for no other program of this user, and nothing that it could start has more rights. */
function hides(library: string): boolean {
  const { symbols } = dlopen(library, { prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 } })
  return symbols.prctl(PR_SET_NO_NEW_PRIVS, 1n, 0n, 0n, 0n) === 0 && symbols.prctl(PR_SET_DUMPABLE, 0n, 0n, 0n, 0n) === 0
}
