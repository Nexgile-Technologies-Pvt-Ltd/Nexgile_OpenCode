/**
 * PRV-6 (#2481), the sixth walk: a customer's own house (docs/cloud/walks.md). The tests in which an agent of a Runtime asks over the systems of the company, with its own copy of the map, run in a
 * container that has no network at all: no internet, no Docker network, only the machine itself. Its systems and the database of the Runtime are PostgreSQL in the same container. So whatever asks
 * for something outside fails here, also what nobody has thought of.
 *
 *   bun scripts/company-map/own-house.ts [<file with tests> …]
 *
 * It needs Docker, and takes the repository as it is, without being able to write into it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const TESTS = ['apps/agent-runtime/src/__tests__/conversations-across.integration.ts', 'infra/dev/company/__tests__/both-worlds.integration.ts']
/** The PostgreSQL of the local stack: there is one place that says which. */
const IMAGE = /^\s*image:\s*(pgvector\/pgvector:\S+)/m.exec(readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8'))?.[1]
if (IMAGE === undefined) throw new Error('infra/compose.yaml names no PostgreSQL.')

/** In the container: is it really closed, then the database, then the tests. */
const INSIDE = `set -e
others=$(ls /sys/class/net | grep -vx lo || true)
if [ -n "$others" ] || [ "$(grep -c . /proc/net/route)" -gt 1 ]; then echo "The house has a way out: $others"; exit 1; fi
if bun -e 'await fetch("https://example.com", { signal: AbortSignal.timeout(3000) })' 2> /dev/null; then echo "The house reaches the internet."; exit 1; fi
echo "The house has no network but itself."
export PATH="$PATH:$(ls -d /usr/lib/postgresql/*/bin | tail -1)"
install -d -o postgres /tmp/data
su postgres -c "$(command -v initdb) -D /tmp/data -A trust" > /dev/null
su postgres -c "$(command -v pg_ctl) -D /tmp/data -o '-c max_connections=300 -c listen_addresses=127.0.0.1' -l /tmp/data/log -w start" > /dev/null
cd /repo
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres HOME=/tmp bun test "$@"`

const files = Bun.argv.length > 2 ? Bun.argv.slice(2) : TESTS
const house = Bun.spawn([
  'docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'bash', '--tmpfs', '/tmp:exec', '--volume', `${ROOT}:/repo:ro`, '--volume', `${process.execPath}:/usr/local/bin/bun:ro`,
  IMAGE, '-c', INSIDE, 'own-house', ...files.map((file) => `./${file.replace(/^\.\//, '')}`),
], { stdout: 'inherit', stderr: 'inherit' })
process.exit(await house.exited)
