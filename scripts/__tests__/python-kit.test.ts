/**
 * The kit for Python (sdks/python, ADK-5) in the same run as everything else: its own tests on each version of Python that it promises,
 * and what only this side can say about it. The packages that it writes are in python-kit-packages.test.ts, one of the guards. Without `uv`
 * nothing of it can run, and the tests say so.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { parseExpression, type Expr } from '@nexgile/agent-spec/expr'
import { freshBlock } from '../../packages/agent-spec/src/files/fresh.ts'
import * as sets from '../../packages/agent-spec/src/signs/sets.ts'
import { SIGNS_FILE, signsFile } from '../python-kit-signs.ts'

const FOLDER = resolve(import.meta.dir, '../../sdks/python')
const VERSIONS = ['3.11', '3.12', '3.13', '3.14', '3.15']
const uv = Bun.which('uv')
if (!uv) console.warn('python-kit.test.ts: uv is not installed, so nothing of sdks/python was tested. See https://docs.astral.sh/uv/.')

// the first run on a machine loads five versions of Python
setDefaultTimeout(300_000)

const run = (version: string, ...command: string[]) => runWith('', version, ...command)

async function runWith(input: string, version: string, ...command: string[]): Promise<{ exit: number; out: string }> {
  // an environment for each version, so that they can run side by side and leave that of a developer alone
  const args = [uv!, 'run', '--quiet', '--frozen', '--isolated', '--python', version, ...command]
  const child = Bun.spawn(args, { cwd: FOLDER, env: { ...process.env, NEXGILE_AGENTS: undefined, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }, stdin: new TextEncoder().encode(input), stdout: 'pipe', stderr: 'pipe' })
  const [out, error, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { exit, out: exit === 0 ? out : out + error }
}

test.skipIf(!uv)('its tests pass with every version of Python that it promises', async () => {
  const ended = await Promise.all(VERSIONS.map((version) => run(version, 'pytest')))
  for (const [at, { exit, out }] of ended.entries()) {
    if (exit !== 0) throw new Error(`Python ${VERSIONS[at]}:\n${out}`)
    expect(out).toMatch(/\d+ passed/)
  }
})

test.skipIf(!uv)('its types are right, and its code has the one form', async () => {
  for (const command of [['mypy', '--no-incremental'], ['ruff', 'check', '--no-cache', '.'], ['ruff', 'format', '--no-cache', '--check', '.']]) {
    const { exit, out } = await run(VERSIONS[0]!, ...command)
    if (exit !== 0) throw new Error(`${command.join(' ')}:\n${out}`)
  }
})

/** What an expression means, without the places in its text. */
const meaning = (text: string): unknown => {
  const parsed = parseExpression(text)
  if (!parsed.ok) throw new Error(`${text}: ${parsed.problem.message}`)
  return JSON.parse(JSON.stringify(parsed.expr, (name, value: unknown) => (name === 'from' || name === 'to' ? undefined : value))) as Expr
}

test.skipIf(!uv)('what it writes in another way than the shared list means the same', async () => {
  const script = 'import json, expression_cases as c; print(json.dumps([[text, str(made)] for text, made in c.OTHERWISE]))'
  const { exit, out } = await run(VERSIONS[0]!, 'python', '-c', `import sys; sys.path.insert(0, ${JSON.stringify(join(FOLDER, 'tests'))}); ${script}`)
  if (exit !== 0) throw new Error(out)
  const pairs = JSON.parse(out) as Array<[theirs: string, ours: string]>
  expect(pairs.length).toBeGreaterThan(0)
  for (const [theirs, ours] of pairs) expect(meaning(ours)).toEqual(meaning(theirs))
})

/** Numbers that look random and are the same in each run. */
function numbers(seed: number) {
  return (below: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
    return (seed >>> 8) % below
  }
}

const PIECES = [
  'a', 'word', ' ', '  ', '\n', '\n\n', '\t', '\r\n', ':', ': ', '#', ' #', '-', '- ', ',', '[', ']', '{', '}', '"', "'", '\\', '|', '>', '%', '@', '`', '&', '*', '!', '?', '=', '<', '...', '$', '${input.a}',
  'null', 'Yes', 'no', 'ye\u017f', 'true', '~', '1', '0', '1.5', '0x1f', '1e3', '.inf', '\u0663', '2027-01-01', 'Größe', '指示', 'تعليمات', '🧰', '\u00a0', '\u2003', '\u200b', '\u2028', '\u0085', '\u00ad', '\ufeff', '\u0007', '\u007f', '\u001c',
]

test.skipIf(!uv)('it writes any value as TypeScript does', async () => {
  const next = numbers(1419)
  const text = () => Array.from({ length: next(4) + (next(12) === 0 ? 20 : 0) }, () => PIECES[next(PIECES.length)]!).join('')
  const value = (depth: number): unknown => {
    const kind = next(depth > 3 ? 8 : 12)
    if (kind < 5) return text()
    if (kind < 6) return next(2) === 0
    if (kind < 7) return next(5) === 0 ? null : next(100_000) - 500
    if (kind < 10) return Object.fromEntries(Array.from({ length: next(6) }, () => [next(8) === 0 ? String(next(20)) : text(), value(depth + 1)]))
    return Array.from({ length: next(5) }, () => value(depth + 1))
  }
  const values = Array.from({ length: 5000 }, () => ({ first: value(0), second: value(0), list: [value(1), value(1)] }))
  await expectSameBytes(values, VERSIONS[0]!)
})

async function expectSameBytes(values: unknown[], version: string): Promise<void> {
  const script = 'import json, sys; from nexgile_adk._yaml import block; print(json.dumps([block(value) for value in json.load(sys.stdin)]))'
  const { exit, out } = await runWith(JSON.stringify(values), version, 'python', '-c', script)
  if (exit !== 0) throw new Error(out)
  const theirs = JSON.parse(out) as string[]
  expect(theirs).toHaveLength(values.length)
  for (const [at, one] of values.entries()) expect(theirs[at]).toBe(freshBlock(one, undefined, 0))
}

test('the kit for Python has the same sets of signs, or run "bun scripts/python-kit-signs.ts"', async () => {
  expect(await Bun.file(SIGNS_FILE).text()).toBe(signsFile())
})

/** What stands beside these signs decides whether they belong to the text. Half of a character is not here: no kit saves it. */
const JOINERS = [
  '\u200b', '\u200c', '\u200d', '\u200e', '\u200f', '\u061c', '\u202e', '\u2069', '\u180b', '\u180d', '\u180e', '\u180f', '\ufe00', '\ufe02', '\ufe03', '\ufe0e', '\ufe0f', '\ufe0f\u20e3', '\u20e3',
  '\u{e0100}', '\u{e01ef}', '\u{e0067}', '\u{e007f}', '\u{1f3fb}', '\u{1f3ff}', '\u2028', '\r', '\n', '\0', '\u001f', '\u3164', '\u2800', '\ufffc', 'a', '7', '#', ' ',
]
/** Texts as people write them, with nothing in them that is written out. */
const RIGHT_AS_THEY_ARE = [
  '👨\u200d👩\u200d👧', '👩🏽\u200d⚕\ufe0f', '❤\ufe0f', '1\ufe0f\u20e3', '🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}', 'می\u200cخواهم', 'क्\u200dष', 'ภาษา\u200bไทย', 'שלום\u200f, 12', '葛\u{e0100}城', 'ᠮᠣ\u180b',
]

test.skipIf(!uv)('a sign that nobody sees is written as TypeScript writes it, in every script and with every version of Python', async () => {
  const next = numbers(1649)
  // the ends of each range of each set, and the two signs beside it: there a set that is another one shows first
  const edges = Object.values(sets).flatMap((set) => {
    const isIn = new RegExp(`^${set}$`, 'u')
    return Array.from({ length: 0x110000 }, (_, code) => code).filter((code) => code > 0 && isIn.test(String.fromCodePoint(code)) !== isIn.test(String.fromCodePoint(code - 1)))
  }).flatMap((code) => [String.fromCodePoint(code - 1), String.fromCodePoint(code)]).filter((sign) => sign.isWellFormed())
  const any = (from: string[]): string => from[(next(4096) * 4096 + next(4096)) % from.length]!
  const text = (): string => Array.from({ length: 2 + next(5) }, () => any([JOINERS, JOINERS, edges, RIGHT_AS_THEY_ARE][next(4)]!)).join('')
  const alone = edges.flatMap((edge) => [edge, `${edge}\u200d${edge}`, `${edge}\u200e${edge}`, `${edge}\u200b${edge}`, `\u05d0${edge}\u200f, ${edge}`])
  const texts = [...RIGHT_AS_THEY_ARE, ...alone, ...Array.from({ length: 20_000 }, text)].map((one) => ({ one }))
  expect(RIGHT_AS_THEY_ARE.map((one) => freshBlock({ one }, undefined, 0))).toEqual(RIGHT_AS_THEY_ARE.map((one) => `one: ${one}`))
  await Promise.all(VERSIONS.map((version) => expectSameBytes(texts, version)))
})
