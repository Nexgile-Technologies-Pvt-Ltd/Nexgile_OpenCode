/**
 * The example programs of `sdks/grpc` against the real Runtime (BLD-11): each makes its client out of `sdks/proto` with the commands of `sdks/grpc/README.md`, and all four see the same.
 *
 * They need their languages on this machine and get their packages from the internet, so they are tried when their names are given:
 *
 *   NEXGILE_GRPC_EXAMPLES=python,go,java,csharp bun run test:platform grpc/__tests__/examples
 *
 * The workflow "Agents, gRPC" (.github/workflows/agents-grpc.yml) does that at each change of the files that they are made of.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { addKey, addPerson } from '../../__tests__/callers.ts'
import { activate } from '../../__tests__/orders.ts'
import { WORKFLOWS } from '../../__tests__/programs-world.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../../__tests__/test-program.ts'
import { TokenService } from '../../__tests__/token-service.ts'
import { type Company, company, freePorts, grpcPart } from './grpc-world.ts'

setDefaultTimeout(600_000)
const SDKS = resolve(import.meta.dir, '../../../../../sdks')
const HEADINGS = { python: 'Python', go: 'Go', java: 'Java', csharp: 'C#' } as const
type Language = keyof typeof HEADINGS
const asked = (process.env.NEXGILE_GRPC_EXAMPLES ?? '').split(',').map((name) => name.trim()).filter((name) => name !== '')

/** What stands under the heading of a language, as somebody copies it. */
async function commandsOf(language: Language): Promise<string> {
  const text = await readFile(join(SDKS, 'grpc/README.md'), 'utf8')
  const found = text.split(/^(?=\*\*)/m).find((part) => part.startsWith(`**${HEADINGS[language]}**`))
  const commands = found && /```sh\n([\s\S]+?)```/.exec(found)?.[1]
  if (!commands?.includes('4711')) throw new Error(`The README has no commands for ${language}`)
  return commands
}

test('the README says for each language how it is done, and the names that are asked for are languages', async () => {
  for (const language of Object.keys(HEADINGS) as Language[]) expect(await commandsOf(language)).toStartWith(`cd ${language}\n`)
  expect(asked.filter((name) => !Object.hasOwn(HEADINGS, name))).toEqual([])
})

let c: Company
let service: TokenService
let t: TestInstallation
let folder: string
let env: Record<string, string>

beforeAll(async () => {
  if (asked.length === 0) return
  ;[c, service] = await Promise.all([company(), TokenService.start()])
  const ports = await freePorts()
  t = await createInstallation((sound) => `${withFeatures('programs')(service.settings(sound).replace(/^ {4}features: .*\n/gm, ''))}${grpcPart(ports, c, { programs: ['{ area: finance, key: Portal, client: shop }'] })}`)
  const program = await t.start({ fetch: undefined })
  await activate(program, WORKFLOWS)
  await addKey(program, 'finance', 'operator', { name: 'Portal' })
  const shop = await addKey(program, 'finance', 'operator')
  const { id } = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  folder = await mkdtemp(join(tmpdir(), 'nexgile-grpc-examples-'))
  await cp(SDKS, folder, { recursive: true, filter: (path) => !/\/(clients|\.venv|target|bin|obj)$|\/sdks\/python$/.test(path) })
  env = {
    NEXGILE_GRPC: `localhost:${ports.port}`, NEXGILE_CA: join(c.folder, 'ca.pem'), NEXGILE_KEY: shop.headers.authorization!.replace('Bearer ', ''),
    NEXGILE_PERSON: await service.personToken(id, 'shop', {}, { lastsS: 3600 }),
  }
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([service?.stop(), c?.remove(), folder && rm(folder, { recursive: true, force: true })])
})

test.each(asked as Language[])('%s makes its client, starts, follows, breaks off, goes on, answers and reads a refusal', async (language) => {
  const order = `${language}-1`
  const child = Bun.spawn(['bash', '-euo', 'pipefail', '-c', (await commandsOf(language)).replaceAll('4711', order)], { cwd: join(folder, 'grpc'), env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(`${language} ends with ${code}:\n${out.slice(-3000)}\n${err.slice(-3000)}`)
  // each language writes a true and the name of a status in its own way, and its tools say what they do before and behind it
  const lines = out.split('\n').map((line) => line.trim())
  const from = lines.findIndex((line) => line.startsWith('started '))
  const to = lines.findIndex((line) => line.startsWith('refused '))
  expect([language, lines.slice(from, to + 1).filter(Boolean).map((line) => line.replace(/^started .*/, (words) => words.toLowerCase()).replace(/^refused (\S+)/, (_, name: string) => `refused ${name.replace('_', '').toLowerCase()}`))]).toEqual([
    language,
    [
      'started true false true', '1 run.started', '2 step.started', 'goes on behind 2', '3 run.waits', `asks Take back ${order}?`, '4 question.answered', '5 step.done', '6 step.started', '7 step.done', '8 run.done',
      'state done', expect.stringMatching(/^refused notfound not_found .+/),
    ],
  ])
  // no secret in what they say
  for (const secret of [env.NEXGILE_KEY!, env.NEXGILE_PERSON!]) expect(out + err).not.toContain(secret)
})
