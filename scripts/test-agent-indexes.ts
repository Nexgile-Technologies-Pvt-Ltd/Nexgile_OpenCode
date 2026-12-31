/**
 * The stores in which a company can have an index for a knowledge base (docs/agents/company-index.md), each as the program of its vendor:
 * `bun run test:indexes`, or `bun run test:indexes qdrant pgvector` for some of them. Each one is a container that this starts, waits for and
 * removes again, for which Docker has to run, and passes the list of tests that its made-up service passes, too. One runs after the other,
 * because two of them do not fit into a small machine. Azure AI Search and Neptune exist only in the cloud: no program can be started for them.
 *
 * `yugabytedb@2025.1` is another version that its vendor still looks after. With `--parts 100000` each one that is named gets so many parts in place
 * of the list of tests: how long they take to write, how long a search takes, and how much of what is nearest it finds.
 *
 * With `--base` a whole knowledge base is kept in it: 50 kills of the program that writes there, the way from our own database into it and back while agents ask, and 50
 * known questions among 10,000 parts. Our own database is the one of `TEST_DATABASE_URL`, and without it one more container.
 *
 * With `--facts` the facts of knowledge bases lie in it (docs/agents/knowledge-facts.md, "In a Neo4j of your own"): 40 known questions, everything that somebody can change
 * over there, 50 kills of the program that writes there, and 200,000 facts. That is for `neo4j` alone.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

interface Program {
  image: string
  /** Its other versions that the vendor looks after, by the word behind the `@`. */
  others?: Record<string, string>
  env?: Record<string, string>
  /** Behind the name of the image. */
  args?: string[]
  options?: string[]
  /** Its port. Several: it says itself at which one an index answers, so they are the same outside. */
  port: number | number[]
  /** Files that have to be there before it starts. */
  files?: Record<string, string>
  /** As the tests want it. */
  address(at: string): string
  /** Throws, or gives false, as long as it does not answer. */
  answers(at: string, container: string): Promise<boolean>
}

const asks = (path: string, headers: Record<string, string> = {}) => async (at: string): Promise<boolean> => (await fetch(`http://${at}${path}`, { headers, signal: AbortSignal.timeout(5_000) })).ok
const http = (at: string): string => `http://${at}`

export const PROGRAMS: Record<string, Program> = {
  pgvector: {
    // The image infra/compose.yaml pins
    image: 'pgvector/pgvector:1.0.0-pg16-trixie@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30', port: 5432, env: { POSTGRES_PASSWORD: 'local' },
    address: (at) => `postgres://postgres:local@${at}/postgres`,
    // while it is set up it listens inside of its machine only, and not at an address
    answers: async (_, container) => (await docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres')).code === 0,
  },
  yugabytedb: {
    // 2025.2.9.1, the version with long support
    image: 'yugabytedb/yugabyte@sha256:197b807e08b59bed2137a050477d0b995fbec45330659d9f0e3ee40ab4c12c34', port: 5433,
    // 2026.1.3.3 and 2025.1.4.0. The one before them, 2024.2, has no index over vectors and is refused
    others: { '2026.1': 'yugabytedb/yugabyte@sha256:5a7ac6780b76cc4953b5d1eabf9112c77d551a3eaf1af08742181c2e40919383', '2025.1': 'yugabytedb/yugabyte@sha256:be935be963ead918d3ba6497505f0b7adb203313ccad710c111f64f697452ede' },
    args: ['bin/yugabyted', 'start', '--background=false', '--tserver_flags=ysql_enable_auth=true'],
    address: (at) => `postgres://yugabyte:yugabyte@${at}/yugabyte`,
    answers: async (_, container) => (await docker('exec', '-e', 'PGPASSWORD=yugabyte', container, 'sh', '-c', 'bin/ysqlsh -h "$(hostname)" -Atc "select 1"')).out === '1',
  },
  arangodb: {
    // 3.12.15, and 3.12.10, the first one that is taken. The vendor looks after 3.12 alone
    image: 'arangodb@sha256:057850a585157fb7d70817a39ee42242155780379573e5d8638d1f2ce593b38e', port: 8529,
    others: { '3.12.10': 'arangodb@sha256:26df533ad687daf363ac6dfb5da409c913eec8b56d852d34403af393a9cee196' },
    env: { ARANGO_ROOT_PASSWORD: 'local-word' }, args: ['--vector-index', 'true'],
    address: http, answers: asks('/_api/version', { authorization: `Basic ${btoa('root:local-word')}` }),
  },
  singlestore: {
    // 10.10.0, and 9.0.23, the oldest that the vendor still looks after. It runs without a licence for development and tests
    image: 'ghcr.io/singlestore-labs/singlestoredb-dev@sha256:27089a3b04350ccbcb1fa49bbd7dfc83bddcd8c05a4df3f13b23288a15e53b6e', port: 3306,
    others: { '9.0': 'ghcr.io/singlestore-labs/singlestoredb-dev@sha256:5c63ad3ae53f282daf56982620799979b9b147a9b65de480327eb974e86bd0f8' },
    env: { ROOT_PASSWORD: 'local-word' },
    address: (at) => `mysql://root:local-word@${at}/`,
    // it answers before its nodes do
    answers: async (_, container) => (await docker('inspect', '--format', '{{.State.Health.Status}}', container)).out === 'healthy',
  },
  neo4j: {
    // 2026.11.0, and 5.26.35, the version with long support. The free edition: it has no roles, and everything else that is needed
    image: 'neo4j@sha256:cc4a557fe6ca37e102b27f2955cacc761d5eb7429d1c7d44da85f3cf28f80fea', port: 7687,
    others: { '5.26': 'neo4j@sha256:1d8d184679210c332c1ce719bc6b4d17dbed03ee80c419d0c10296fe6ecf3fd5' },
    env: { NEO4J_AUTH: 'neo4j/local-word' },
    address: (at) => `bolt://neo4j:local-word@${at}`,
    answers: async (_, container) => (await docker('exec', container, 'cypher-shell', '-u', 'neo4j', '-p', 'local-word', 'RETURN 1')).code === 0,
  },
  qdrant: {
    image: 'qdrant/qdrant:v1.21.0@sha256:2cbc4543e574deb7df55e41eea0acfe577765ed5c3eebd850e9b6000466aeb23', port: 6333, env: { QDRANT__SERVICE__API_KEY: 'local-key' },
    address: http, answers: asks('/readyz'),
  },
  opensearch: {
    image: 'opensearchproject/opensearch@sha256:e4376b22e50c281676aba06a35eefcb28c6481d956ac751c71f2a4551eb4a108', port: 9200,
    env: { 'discovery.type': 'single-node', DISABLE_SECURITY_PLUGIN: 'true', OPENSEARCH_JAVA_OPTS: '-Xms768m -Xmx768m', 'cluster.routing.allocation.disk.threshold_enabled': 'false' },
    address: http, answers: asks('/_cluster/health?wait_for_status=yellow&timeout=3s'),
  },
  elasticsearch: {
    image: 'elasticsearch:9.2.3@sha256:f1eee5cad02476a967aa040406c38e6e176b9eea4e0b99e997dcf8079e8ca0c2', port: 9200,
    env: { 'discovery.type': 'single-node', ELASTIC_PASSWORD: 'local-word', 'xpack.security.http.ssl.enabled': 'false', ES_JAVA_OPTS: '-Xms768m -Xmx768m', 'cluster.routing.allocation.disk.threshold_enabled': 'false' },
    address: http, answers: asks('/_cluster/health?wait_for_status=yellow&timeout=3s', { authorization: `Basic ${btoa('elastic:local-word')}` }),
  },
  weaviate: {
    image: 'semitechnologies/weaviate:1.41.3@sha256:e300d41faf1cff599b567b3120c658a5bb7edc7eef8334951316cafb2ae814c2', port: 8080,
    args: ['--host', '0.0.0.0', '--port', '8080', '--scheme', 'http'],
    env: {
      AUTHENTICATION_ANONYMOUS_ACCESS_ENABLED: 'false', AUTHENTICATION_APIKEY_ENABLED: 'true', AUTHENTICATION_APIKEY_ALLOWED_KEYS: 'local-key', AUTHENTICATION_APIKEY_USERS: 'reader',
      PERSISTENCE_DATA_PATH: '/var/lib/weaviate', DEFAULT_VECTORIZER_MODULE: 'none', CLUSTER_HOSTNAME: 'node1',
    },
    address: http, answers: asks('/v1/.well-known/ready'),
  },
  milvus: {
    image: 'milvusdb/milvus:v2.6.8@sha256:fde3d7f4467b06b6405dcd42687c247f0e8113b21d39f3d4b483a90a6f071194', port: 19530,
    args: ['milvus', 'run', 'standalone'], options: ['--security-opt', 'seccomp:unconfined'],
    env: { ETCD_USE_EMBED: 'true', ETCD_DATA_DIR: '/var/lib/milvus/etcd', ETCD_CONFIG_PATH: '/milvus/configs/embedEtcd.yaml', COMMON_STORAGETYPE: 'local', DEPLOY_MODE: 'STANDALONE' },
    files: {
      '/milvus/configs/embedEtcd.yaml': "listen-client-urls: http://0.0.0.0:2379\nadvertise-client-urls: http://0.0.0.0:2379\nquota-backend-bytes: 4294967296\nauto-compaction-mode: revision\nauto-compaction-retention: '1000'\n",
      '/milvus/configs/user.yaml': 'common:\n  security:\n    authorizationEnabled: true\n',
    },
    address: http,
    async answers(at) {
      const answer = await fetch(`http://${at}/v2/vectordb/collections/list`, { method: 'POST', headers: { authorization: 'Bearer root:Milvus', 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5_000) })
      return ((await answer.json()) as { code?: number }).code === 0
    },
  },
  pinecone: {
    image: 'ghcr.io/pinecone-io/pinecone-local:v1.0.0.rc0@sha256:0f944585830a30c37260ac6534c7c206280490947e1ddbb716474166b517b6c7', port: Array.from({ length: 11 }, (_, n) => 5080 + n),
    env: { PORT: '5080', PINECONE_HOST: 'localhost' }, address: http, answers: asks('/indexes', { 'api-key': 'local-key' }),
  },
  'mongodb-atlas': {
    image: 'mongodb/mongodb-atlas-local@sha256:db2837cf73c51510939b832edd4a6a78e0fec7c2395a08e10f2b3aa0b90ebab6', port: 27017,
    options: ['--tmpfs', '/data:size=2g,mode=1777'], env: { MONGODB_INITDB_ROOT_USERNAME: 'reader', MONGODB_INITDB_ROOT_PASSWORD: 'local' },
    address: (at) => `mongodb://reader:local@${at}/?directConnection=true`,
    // its own look also asks the program that searches
    answers: async (_, container) => (await docker('exec', container, '/usr/local/bin/runner', 'healthcheck')).code === 0,
  },
}
const READY_WITHIN_MS = 240_000

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

async function docker(...args: string[]): Promise<{ code: number; out: string; problem: string }> {
  const child = Bun.spawn(['docker', ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, problem] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code: await child.exited, out: out.trim(), problem: problem.trim() }
}
/** What it writes to its output. Throws what Docker said when it did not work. */
async function must(...args: string[]): Promise<string> {
  const { code, out, problem } = await docker(...args)
  if (code !== 0) throw new Error(`docker ${args[0]}: ${problem}`)
  return out
}

async function begin(name: string, { image, env = {}, args = [], options = [], port, files = {} }: Program): Promise<{ container: string; at: string }> {
  const ports = Array.isArray(port) ? port.map((one) => `127.0.0.1:${one}:${one}`) : [`127.0.0.1::${port}`]
  const pulled = await docker('image', 'inspect', image)
  if (pulled.code !== 0) await must('pull', '--quiet', image)
  const container = await must('create', '--label', `nexgile.test=index-${name}`, ...options, ...ports.flatMap((one) => ['-p', one]), ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]), image, ...args)
  try {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-index-'))
    try {
      for (const [path, text] of Object.entries(files)) {
        const file = join(folder, 'file')
        writeFileSync(file, text, { mode: 0o644 })
        await must('cp', file, `${container}:${path}`)
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
    await must('start', container)
    const first = Array.isArray(port) ? port[0]! : port
    return { container, at: (await must('port', container, `${first}/tcp`)).split('\n')[0]! }
  } catch (error) {
    await docker('rm', '-f', '-v', container)
    throw error
  }
}

async function untilItAnswers({ answers }: Program, at: string, container: string): Promise<void> {
  const until = performance.now() + READY_WITHIN_MS
  while (!(await answers(at, container).catch(() => false))) {
    const isRunning = (await docker('inspect', '--format', '{{.State.Running}}', container)).out === 'true'
    if (!isRunning || performance.now() > until) throw new Error(`${isRunning ? `It did not answer within ${READY_WITHIN_MS / 1_000} seconds.` : 'It has ended.'}\n${(({ out, problem }) => `${out}\n${problem}`)(await docker('logs', '--tail', '30', container))}`)
    await Bun.sleep(500)
  }
}

/** Every program, and each other version of it behind an `@`. */
export const NAMES: string[] = Object.entries(PROGRAMS).flatMap(([name, { others = {} }]) => [name, ...Object.keys(others).map((version) => `${name}@${version}`)])
const programOf = (called: string): { name: string; program: Program } => {
  const [name = '', version] = called.split('@')
  const program = PROGRAMS[name]!
  return { name, program: version === undefined ? program : { ...program, image: program.others![version]! } }
}

/** What `--base` can be asked of: the databases with a language for questions, in which a base keeps an index of its own beside other data. */
export const WITH_BASE = ['yugabytedb', 'arangodb', 'singlestore', 'neo4j']

/** What `--facts` can be asked of. */
export const WITH_FACTS = ['neo4j', 'neo4j@5.26']
/** The tests of the facts that somebody can run against the program itself. */
export const FACT_TESTS = ['__tests__/questions.integration', '__tests__/reading.integration', 'graph/__tests__/probe.test', ...['keeps', 'reads', 'stops', 'killed', 'many'].map((one) => `graph/__tests__/${one}.integration`)]

/** One program that answers. `place`: what `NEXGILE_INDEX_PROGRAMS` takes. */
export async function startProgram(called: string): Promise<{ name: string; address: string; place: string; stop(): Promise<void> }> {
  const { name, program } = programOf(called)
  const { container, at } = await begin(name, program)
  const remove = async (): Promise<void> => void (await docker('rm', '-f', '-v', container))
  const stopped = (): void => void remove().then(() => process.exit(130))
  const signals = process as unknown as Record<'once' | 'off', (event: 'SIGINT' | 'SIGTERM', listener: () => void) => void>
  for (const one of ['SIGINT', 'SIGTERM'] as const) signals.once(one, stopped)
  const stop = async (): Promise<void> => {
    for (const one of ['SIGINT', 'SIGTERM'] as const) signals.off(one, stopped)
    await remove()
  }
  try {
    await untilItAnswers(program, at, container)
  } catch (error) {
    await stop()
    throw error
  }
  const address = program.address(at)
  return { name, address, place: `${name}=${address}`, stop }
}

/** Whether the tests went well with it. `parts`: so many of them in place of the list of tests. `own`: our own database, for the tests of a whole knowledge base, or of its facts, in place of the list. */
async function tried(called: string, { parts, own, isOfFacts }: { parts: number; own: string | null; isOfFacts: boolean }): Promise<boolean> {
  const { name, address, stop } = await startProgram(called)
  try {
    const files = isOfFacts ? FACT_TESTS.map((one) => `./src/knowledge-facts/${one}.ts`) : own === null ? ['./src/connectors/company-index/__tests__/programs.integration.ts', './src/proof/indexes/__tests__/programs.integration.ts'] : ['killed', 'moves', 'many'].map((one) => `./src/knowledge-bases/__tests__/own-index-${one}.integration.ts`)
    const child = Bun.spawn(['bun', 'test', '--timeout', '60000', ...files], {
      cwd: join(root, 'packages/agent-runtime'), stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, ...(isOfFacts ? { NEXGILE_FACTS_NEO4J: address } : { NEXGILE_INDEX_PROGRAMS: `${name}=${address}` }), ...(parts > 0 && { NEXGILE_INDEX_PARTS: String(parts) }), ...(own !== null && { TEST_DATABASE_URL: own }) },
    })
    return (await child.exited) === 0
  } finally {
    await stop()
  }
}

if (import.meta.main) {
  const { positionals: wanted, values } = parseArgs({ args: Bun.argv.slice(2), options: { parts: { type: 'string', default: '0' }, base: { type: 'boolean', default: false }, facts: { type: 'boolean', default: false } }, allowPositionals: true })
  const parts = Number(values.parts)
  const unknown = wanted.filter((name) => !NAMES.includes(name))
  if (unknown.length > 0) {
    console.error(`There is no program for ${unknown.join(', ')}. There are: ${NAMES.join(', ')}.`)
    process.exit(2)
  }
  if (!Number.isInteger(parts) || (parts > 0 && wanted.length === 0)) {
    console.error('Write a whole number behind --parts, and the names of the programs that get them.')
    process.exit(2)
  }
  if (values.base && (parts > 0 || wanted.length === 0 || wanted.some((name) => !WITH_BASE.includes(programOf(name).name)))) {
    console.error(`Write the names of the programs before --base, and no --parts. It is for ${WITH_BASE.join(', ')}.`)
    process.exit(2)
  }
  if (values.facts && (values.base || parts > 0 || wanted.length === 0 || wanted.some((name) => !WITH_FACTS.includes(name)))) {
    console.error(`Write the names of the programs before --facts, and neither --base nor --parts. It is for ${WITH_FACTS.join(' and ')}.`)
    process.exit(2)
  }
  const needsOwn = values.base || values.facts
  const given = process.env.TEST_DATABASE_URL
  const beside = needsOwn && !given ? await begin('pgvector', PROGRAMS.pgvector!) : null
  if (beside) await untilItAnswers(PROGRAMS.pgvector!, beside.at, beside.container)
  const own = !needsOwn ? null : (given ?? PROGRAMS.pgvector!.address(beside!.at))
  const failed: string[] = []
  for (const name of wanted.length > 0 ? wanted : NAMES) {
    console.log(`== ${name}`)
    const isWell = await tried(name, { parts, own, isOfFacts: values.facts }).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error)
      return false
    })
    if (!isWell) failed.push(name)
  }
  if (beside) await docker('rm', '-f', '-v', beside.container)
  if (failed.length > 0) console.error(`Not well: ${failed.join(', ')}`)
  process.exit(failed.length > 0 ? 1 : 0)
}
