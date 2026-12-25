/** What Docker says, in words that help. A small script stands for its command: real containers are tried by hand (docs/agents/dev.md). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CommandError } from '../../exit.ts'
import { useDocker } from '../database.ts'
import { openDocker } from '../docker.ts'
import { openPlace, type Place } from '../place.ts'

let folder: string
let place: Place
let at = 0
beforeAll(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'dev docker ')))
  mkdirSync(join(folder, 'pkg'))
  place = await openPlace(join(folder, 'pkg'), { cwd: folder, env: {}, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal })
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** The variables of a shell in which `docker` is this script. Its first word is in `$1`. */
function withDocker(script: string | null): Record<string, string> {
  const bin = join(folder, `bin ${at++}`)
  mkdirSync(bin)
  if (script !== null) {
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\n${script}\n`)
    chmodSync(join(bin, 'docker'), 0o755)
  }
  return { PATH: script === null ? bin : `${bin}:/usr/bin:/bin` }
}
const said: string[] = []
const start = async (script: string | null): Promise<string> => {
  said.length = 0
  const env = withDocker(script)
  const { signal } = new AbortController()
  try {
    const docker = await openDocker(place.keys.id, env, (line) => said.push(line), signal)
    await useDocker(docker, place, env, () => Promise.resolve(), signal)
  } catch (err) {
    if (!(err instanceof CommandError)) throw err
    expect(err.exit).toBe(1)
    expect(err.message).not.toContain(place.keys.database)
    return err.message
  }
  return 'it started'
}

describe.skipIf(process.platform === 'win32')('Docker', () => {
  test('is not there, is not started, or is not for this person', async () => {
    expect(await start(null)).toStartWith('There is no Docker on this machine, and this command needs a database. Install Docker (https://docs.docker.com/get-started/get-docker/), or give the address of a PostgreSQL 16 with --database.')
    expect(await start('echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2; exit 1')).toMatch(/^Docker is installed and not started: Cannot connect .*\. Start it \(Docker Desktop, or "sudo systemctl start docker"\), or give the address/)
    expect(await start('echo "permission denied while trying to connect to the Docker daemon socket" >&2; exit 1')).toMatch(/^Docker is here, and you may not use it: permission denied .* add yourself to the group "docker"/)
  })

  test('cannot download the image, and says that it tries', async () => {
    expect(await start('case "$1" in version) echo 29;; image) exit 1;; pull) echo "Error response from daemon: Get https://registry-1.docker.io/v2/: dial tcp: no such host" >&2; exit 1;; esac')).toBe('Docker could not download postgres:16-alpine: Error response from daemon: Get https://registry-1.docker.io/v2/: dial tcp: no such host')
    expect(said).toEqual(['Downloading postgres:16-alpine, once ...'])
  })

  test('has a container that ends: a full disk, files of another version, and anything else with its log', async () => {
    const ends = (words: string) => start(`case "$1" in version) echo 29;; image) ;; port) exit 1;; run) echo "${words}"; exit 1;; esac`)
    expect(await ends('initdb: error: could not create directory: No space left on device')).toBe('The container of the database ended, because the disk is full. Make room ("docker system df" shows what Docker keeps) and start again.')
    expect(await ends('FATAL:  database files are incompatible with server')).toBe('The data of this folder were made by another version of PostgreSQL. "nexgile-agents dev --forget" deletes them.')
    expect(await ends('first\nFATAL:  it does not want to\nlast')).toBe('The container of the database ended by itself with 1: FATAL:  it does not want to. All of its log is in pkg/.nexgile/dev/database.log.')
  })
})
