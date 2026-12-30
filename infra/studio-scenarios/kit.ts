/** The tests of a package as a developer runs them: `nexgile-agents test` with the Runtime as a program, DeepSeek and made-up business systems. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { mainPart, readReport } from '@nexgile/agent-spec/test-report'
import { must, short } from './scenario.ts'
import { ROOT, type TextFile } from './studio.ts'
import { needsModel } from './tries.ts'

const SYSTEMS = 'http://127.0.0.1:4151'
export const needsKit = async (): Promise<string | null> =>
  needsModel()
  ?? (process.env.TEST_DATABASE_URL ? null : 'it needs a PostgreSQL of this machine: TEST_DATABASE_URL')
  // The made-up systems of this machine, which speak no TLS (OPS-05 sast).
  // nosemgrep: react-insecure-request
  ?? (await fetch(`${SYSTEMS}/_dev`).then(({ ok }) => (ok ? null : 'the made-up business systems do not answer'), () => 'it needs the made-up business systems: bun run agents:dev'))

/** The made-up systems of `bun run agents:dev`; each test gets one of its own. */
const SETTINGS = `connections:
  ledgerly:
    kind: http
    settings: { url: "${SYSTEMS}/ledgerly", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "${SYSTEMS}/_dev/worlds", system: ledgerly }
`

export interface Tested {
  report: Uint8Array
  cases: number
  /** The tests that did not pass in every run. */
  notPassed: string[]
}

/** Runs all tests of the package three times each. */
export async function testPackage(files: readonly TextFile[], { modelService = 'https://api.deepseek.com/v1' } = {}): Promise<Tested> {
  const folder = await mkdtemp(join(tmpdir(), 'studio-kit-'))
  try {
    const at = join(folder, 'package'), report = join(folder, 'report.json')
    for (const { path, content } of [...files, { path: '.nexgile-dev.yaml', content: SETTINGS }]) {
      await mkdir(dirname(join(at, path)), { recursive: true })
      await writeFile(join(at, path), content)
    }
    const run = Bun.spawn(
      [process.execPath, 'packages/adk/src/cli/main.ts', 'test', at, '--program', 'apps/agent-runtime/src/main.ts', '--model', 'deepseek-flash', '--model-service', modelService,
        '--model-key', 'DEEPSEEK_API_KEY', '--report', report, '--by', 'person:owner@acme.test'],
      { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, NEXGILE_DEV_DATABASE: process.env.TEST_DATABASE_URL, LEDGERLY_KEY: 'made-up-ledgerly-key' } },
    )
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
    must(await Bun.file(report).exists(), `the kit wrote no report: ${short(`${err}\n${out}`.trim().slice(-600), 600)}`)
    const bytes = await Bun.file(report).bytes()
    const read = readReport(bytes)
    must(read.ok, 'nobody can read the report of the kit')
    const { cases } = mainPart(read.report)
    return { report: bytes, cases: cases.length, notPassed: cases.filter(({ runs }) => runs.some(({ result }) => result !== 'passed')).map(({ id }) => id).sort() }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
