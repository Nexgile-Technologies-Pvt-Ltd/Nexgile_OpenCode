/**
 * The tests of what agents read, on real servers: `bun run test:databases`, or `bun run test:databases mysql oracle` for some of them. Each
 * server is the one of `TEST_MYSQL_URL` and so on, or a container that the test starts and stops, for which Docker has to run. PostgreSQL is
 * in `bun run test:platform`, and here is only one that wants to see a certificate. Several names run one after the other, because two servers and their tests do not fit into a small machine.
 */
const FOLDERS = ['packages/agent-runtime/src', 'apps/agent-runtime/src', 'apps/platform-api/src/data-connections', 'apps/platform-api/src/company-map']
/** Files that are not called like their database. */
const OTHERS: Record<string, string[]> = {
  sqlserver: ['command-line-map', 'sqlserver-identity'].map((name) => `apps/agent-runtime/src/__tests__/${name}.container.ts`).concat('packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-access.container.ts'),
}

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const files = new Map<string, string[]>()
for (const folder of FOLDERS) {
  for (const file of new Bun.Glob(`${folder}/**/__tests__/**/*.container.ts`).scanSync(root)) {
    const path = file.replaceAll('\\', '/')
    const database = Object.keys(OTHERS).find((name) => OTHERS[name]!.includes(path)) ?? path.split('/').at(-1)!.replace('.container.ts', '')
    files.set(database, [...(files.get(database) ?? []), path])
  }
}

const wanted = Bun.argv.slice(2)
const unknown = wanted.filter((name) => !files.has(name))
if (unknown.length > 0) {
  console.error(`There are no tests for ${unknown.join(', ')}. There are: ${[...files.keys()].sort().join(', ')}.`)
  process.exit(2)
}
// Some of them run a whole Runtime beside the server. Without this they would begin, fail after minutes and leave their server behind
if (!process.env.TEST_DATABASE_URL) {
  console.error('TEST_DATABASE_URL is missing: the Runtime of these tests keeps its cases in a PostgreSQL (docs/cloud/database.md).')
  process.exit(2)
}
let failed = false
for (const name of wanted.length > 0 ? wanted : [...files.keys()].sort()) {
  const child = Bun.spawn(['bun', 'test', ...files.get(name)!.sort().map((file) => `./${file}`)], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] })
  if ((await child.exited) !== 0) failed = true
}
process.exit(failed ? 1 : 0)
