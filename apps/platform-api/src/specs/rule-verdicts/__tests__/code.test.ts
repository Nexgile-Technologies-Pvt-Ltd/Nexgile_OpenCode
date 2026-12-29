/** OLD-3 without a database: the code that rules are shown with, from a repository of a few made-up files. */
import { describe, expect, test } from 'bun:test'
import { codeOfRules, neededCode, RULE_CODE_LIMITS, RuleCodeFiles, type CodeFiles, type RuleCodeEnv } from '../code.ts'
import type { CodePlace, VerdictRow } from '../store.ts'

const COMMIT = 'a'.repeat(40)
const filler = (n: number) => Array.from({ length: n }, (_, i) => `function filler${i}() {\n  return ${i}\n}\n`).join('\n')
const FILES: Record<string, string> = {
  'src/reminder.ts': "import { DAYS_LATE } from './limits'\n\nexport function reminder(late: number) {\n  return late > DAYS_LATE ? letter(late) : null\n}\n",
  'src/limits.ts': `${filler(120)}\nexport const DAYS_LATE = 14\n`,
  'src/letter.ts': 'export function letter(late: number) {\n  return `5.00 after ${late}`\n}\n',
  'src/secret.ts': "const api = 'AKIAIOSFODNN7EXAMPLZ'\nexport const FEE = 5\n", // gitleaks:allow: a test value, not a secret (OPS-05)
  'lib/letter.ts': 'export function letter() {}\n',
}
const files = (more: Record<string, string> = {}, asked: string[] = []): CodeFiles => {
  const all = { ...FILES, ...more }
  const paths = Object.keys(all)
  const base = (p: string) => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').toLowerCase()
  return {
    async text({ path }) {
      asked.push(path)
      return all[path] ?? 'code_gone'
    },
    tree: async () => ({ commit: COMMIT, paths, byBase: Map.groupBy(paths, base) }),
  }
}
const place = (path: string, from: number, to = from): CodePlace => ({ repositoryId: 'r', repository: 'acme/policies', path, from, to, commit: COMMIT })
const rule = (id: string, code: CodePlace[], more: Partial<VerdictRow> = {}) => ({ id, code, needs: null, askedMore: false, ...more })

describe('the code of some rules', () => {
  test('is the lines they rest on with their surroundings, and what other files say about their names', async () => {
    const { blocks, of, missing, commits } = await codeOfRules(files(), [rule('1', [place('src/reminder.ts', 4)])])
    expect(blocks[0]).toMatchObject({ key: 'C1', path: 'src/reminder.ts', why: 'evidence', from: 1 })
    expect(blocks.find((b) => b.path === 'src/limits.ts')).toMatchObject({ why: 'names' })
    expect(blocks.find((b) => b.path === 'src/limits.ts')!.code).toContain('DAYS_LATE = 14')
    expect(blocks.find((b) => b.path === 'src/limits.ts')!.code).not.toContain('filler5')
    // the file of that name that stands nearest
    expect(blocks.map((b) => b.path)).not.toContain('lib/letter.ts')
    expect(of.get('1')![0]).toEqual({ key: 'C1', lines: [{ from: 4, to: 4 }] })
    expect([missing.size, commits.get('1')]).toEqual([0, COMMIT])
  })
  test('is shown once for two rules of one place', async () => {
    const { blocks, of } = await codeOfRules(files(), [rule('1', [place('src/letter.ts', 2)]), rule('2', [place('src/letter.ts', 1)])])
    expect(blocks.filter((b) => b.path === 'src/letter.ts')).toHaveLength(1)
    expect(of.get('1')![0]!.key).toBe(of.get('2')![0]!.key)
  })
  test('has no credential in it', async () => {
    const { blocks } = await codeOfRules(files(), [rule('1', [place('src/secret.ts', 2)])])
    expect(blocks[0]!.code).toContain('FEE = 5')
    expect(blocks[0]!.code).not.toContain('AKIAIOSFODNN7EXAMPLZ') // gitleaks:allow: a test value, not a secret (OPS-05)
  })
  test('of a file that is gone there is none, and the rule says why; one place that is there is enough', async () => {
    const one = await codeOfRules(files(), [rule('1', [place('src/gone.ts', 1)]), rule('2', [place('src/gone.ts', 1), place('src/letter.ts', 2)]), rule('3', [place('src/letter.ts', 900)])])
    expect([...one.missing]).toEqual([['1', 'code_gone'], ['3', 'code_gone']])
    expect([...one.of.keys()]).toEqual(['2'])
  })
  test('looks for names in few other files', async () => {
    const names = Array.from({ length: 9 }, (_, i) => `helper${i}`)
    const more = Object.fromEntries(names.map((n) => [`src/${n}.ts`, `export const ${n} = 5\n`]))
    const { blocks } = await codeOfRules(files({ ...more, 'src/all.ts': `export const total = (a: number) => ${names.map((n) => `${n} * a`).join(' + ')}\n` }), [rule('1', [place('src/all.ts', 1)])])
    expect(blocks.filter((b) => b.why === 'names')).toHaveLength(RULE_CODE_LIMITS.otherFiles)
  })
  test('that is too much for one prompt loses what only helps, never the lines themselves', async () => {
    const wide = (name: string) => `export const ${name} = [\n${Array.from({ length: 200 }, (_, i) => `  '${name}${i} ${'x'.repeat(180)}',`).join('\n')}\n]\n`
    const more = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`src/table${i}.ts`, wide(`table${i}`)]))
    const rules = Array.from({ length: 16 }, (_, i) => rule(String(i), [place(`src/table${i}.ts`, 3), place('src/reminder.ts', 4)]))
    const { blocks, of } = await codeOfRules(files(more), rules)
    expect(blocks.every((b) => b.why === 'evidence')).toBe(true)
    expect(of.size).toBe(16)
    // with room enough the same rules see what helps
    expect((await codeOfRules(files(), [rule('1', [place('src/reminder.ts', 4)])])).blocks.some((b) => b.why === 'names')).toBe(true)
  })
})

describe('what a reader asked for', () => {
  const own = { code: [place('src/reminder.ts', 4)] }
  const paths = async (needs: string, more: Record<string, string> = {}) => [...new Set((await neededCode(files(more), own, needs)).map((p) => p.path))]
  test('is a file by its name or path, or a routine of the same file', async () => {
    expect(await paths('letter')).toEqual(['src/letter.ts', 'lib/letter.ts'])
    expect(await paths('the file lib/letter.ts, please')).toEqual(['lib/letter.ts'])
    expect(await paths('`limits.ts`')).toEqual(['src/limits.ts'])
    expect(await paths('NOWHERE')).toEqual([])
    expect(await paths('')).toEqual([])
  })
  test('is shown only to the reader that comes after the question', async () => {
    const asked = { needs: 'src/secret.ts', askedMore: true }
    const shown = async (more: object) => (await codeOfRules(files(), [rule('1', own.code, more)])).blocks.filter((b) => b.why === 'asked').map((b) => b.path)
    expect(await shown(asked)).toEqual(['src/secret.ts'])
    expect(await shown({ ...asked, askedMore: false })).toEqual([])
    expect(await shown({ ...asked, needs: null })).toEqual([])
  })
  test('of a long file only what was named with it, else its beginning', async () => {
    const [part, ...none] = await neededCode(files(), own, 'limits.ts DAYS_LATE')
    expect(none).toEqual([])
    expect(part!.to - part!.from).toBeLessThan(5)
    const [start] = await neededCode(files(), own, 'limits.ts')
    expect(start).toMatchObject({ from: 1, to: RULE_CODE_LIMITS.askedLines, asked: true })
  })
})

describe('the files of the repositories', () => {
  const repo = { id: 'r', gitRepositoryId: 'GIT-1', owner: 'acme', name: 'policies', defaultBranch: 'main', silent: false, codePage: null }
  const reads: string[] = []
  const host = { readFileAt: async (_: unknown, commit: string, path: string) => (reads.push(`${commit} ${path}`), path === 'gone.ts' ? null : { bytes: new TextEncoder().encode(`// ${path}`) }), getBranchHead: async () => ({ commitSha: 'head' }) }
  const env = { evidence: { host: () => host }, hidden: async () => (path: string) => path.startsWith('private/') } as unknown as RuleCodeEnv
  const of = (readable: string[] | null, more: object = {}) => new RuleCodeFiles(env, 'o', [{ ...repo, ...more }] as never, [], readable === null ? null : new Set(readable))
  test('are read once, at their commit or at the head', async () => {
    const all = of(null)
    expect(await Promise.all([1, 2].map(() => all.text({ repositoryId: 'r', path: 'a.ts', commit: 'c1' })))).toEqual(['// a.ts', '// a.ts'])
    expect(await all.text({ repositoryId: 'r', path: 'a.ts', commit: null })).toBe('// a.ts')
    expect(reads).toEqual(['c1 a.ts', 'head a.ts'])
  })
  test('not one that the person may not open, that is kept from agents, or that is not there', async () => {
    const at = (path: string, repositoryId: string | null = 'r') => ({ repositoryId, path, commit: 'c1' })
    expect(await of(['git-1']).text(at('a.ts'))).toBe('// a.ts')
    expect(await of(['git-2']).text(at('a.ts'))).toBe('no_access')
    expect(await of([]).text(at('a.ts'))).toBe('no_access')
    expect(await of(null).text(at('private/a.ts'))).toBe('hidden')
    expect(await of(null).text(at('gone.ts'))).toBe('code_gone')
    expect(await of(null).text(at('a.ts', 'x'))).toBe('code_gone')
    expect(await of(null).text(at('a.ts', null))).toBe('code_gone')
    expect(await of(null, { silent: true }).text(at('a.ts'))).toBe('code_gone')
  })
})
