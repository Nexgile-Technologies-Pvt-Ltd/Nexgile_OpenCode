import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { findClaudeInstructions, importsOf, type ClaudeInstructionsInput } from '../claude-md.ts'
import { buildSteeringContext, CLAUDE_MD_FILE_MAX_CHARS, claudeMdForSubAgent } from '../inclusion.ts'

let root: string
let repo: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'claude-md-')))
  repo = join(root, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const put = (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
}
const found = (input: Partial<ClaudeInstructionsInput> = {}) => findClaudeInstructions({ projectRoot: repo, ...input })
const names = (input?: Partial<ClaudeInstructionsInput>) => found(input).map(({ name }) => name)
/** What a chat of the Claude program is told, without anything of this computer. */
const told = (input: Partial<Parameters<typeof buildSteeringContext>[0]> = {}) =>
  buildSteeringContext({ projectRoot: repo, message: 'Hello', projectTrusted: true, claudeMd: true, globalDir: join(root, 'none'), globalAgentsMdPath: join(root, 'none.md'), ...input })

describe('the instructions of a repository for the Claude program', () => {
  it('are all its places, in the order of the program', () => {
    put({ 'CLAUDE.md': 'a', '.claude/CLAUDE.md': 'b', 'CLAUDE.local.md': 'c', '.claude/rules/two.md': 'e', '.claude/rules/deep/one.md': 'd', '.claude/rules/notes.txt': 'f', 'README.md': 'g' })
    expect(names()).toEqual(['CLAUDE.md', '.claude/CLAUDE.md', '.claude/rules/deep/one.md', '.claude/rules/two.md', 'CLAUDE.local.md'])
    expect(names({ projectRoot: join(root, 'nothing') })).toEqual([])
  })

  it('come from the folders above a project in a checkout too, and not from above the checkout', () => {
    writeFileSync(join(root, 'CLAUDE.md'), 'outside')
    put({ 'CLAUDE.md': 'top', 'apps/CLAUDE.md': 'apps', 'apps/web/CLAUDE.md': 'web', 'apps/api/CLAUDE.md': 'api' })
    expect(names({ projectRoot: join(repo, 'apps/web') })).toEqual(['../../CLAUDE.md', '../CLAUDE.md', 'CLAUDE.md'])
  })

  it('of a folder below come once the chat works on a file there, the nearest last', () => {
    put({ 'CLAUDE.md': 'top', 'apps/CLAUDE.md': 'apps', 'apps/web/claude.md': 'web', 'apps/api/CLAUDE.md': 'api', 'apps/web/src/a.ts': '', 'apps/web/src/b.ts': '' })
    expect(found({ involvedFiles: [join(repo, 'apps/web/src/a.ts'), join(repo, 'apps/web/src/b.ts'), join(root, 'elsewhere.ts')] }).map(({ name, reason }) => [name, reason])).toEqual([
      ['CLAUDE.md', { kind: 'agents-md' }],
      ['apps/CLAUDE.md', { kind: 'agents-md', files: ['apps/web/src/a.ts', 'apps/web/src/b.ts'] }],
      ['apps/web/claude.md', { kind: 'agents-md', files: ['apps/web/src/a.ts', 'apps/web/src/b.ts'] }],
    ])
  })

  it('a rule for some files comes with these files, from the folder it stands in, without its head', () => {
    put({ '.claude/rules/list.md': '---\npaths:\n  - "src/**/*.{ts,tsx}"\n  - lib/*.js\n---\nLIST', '.claude/rules/one.md': '---\npaths: "docs/**"\n---\nONE', '.claude/rules/all.md': '---\ntitle: All\n---\nALL', '.claude/rules/broken.md': '---\n: [\n---\nBROKEN' })
    expect(names()).toEqual(['.claude/rules/all.md', '.claude/rules/broken.md'])
    const rule = found({ involvedFiles: [join(repo, 'src/deep/a.tsx'), join(repo, 'src/a.css')] }).find(({ name }) => name.endsWith('list.md'))
    expect(rule).toMatchObject({ body: 'LIST', reason: { kind: 'fileMatch', files: ['src/deep/a.tsx'] } })
    expect(names({ projectRoot: join(repo, 'docs'), involvedFiles: [join(repo, 'docs/a.md')] })).toContain('../.claude/rules/one.md')
  })

  it('a head that is a program is not run', () => {
    put({ '.claude/rules/code.md': `---js\nrequire('fs').writeFileSync(${JSON.stringify(join(root, 'ran'))}, '')\n---\nCODE` })
    expect(names()).toEqual(['.claude/rules/code.md'])
    expect(() => realpathSync(join(root, 'ran'))).toThrow()
  })

  it('bring what they name with an `@`, from the folder of the file that names it, once, and through four files', () => {
    put({
      'CLAUDE.md': 'Read @docs/a.md, @./docs/b.md and @AGENTS.md. Ask @someone.\n`@docs/no.md`\n```\n@docs/no.md\n```\n@docs/no.md#no\nname@docs/never.md', 'AGENTS.md': 'agents', 'docs/a.md': '@b.md @../CLAUDE.md', 'docs/b.md': 'b',
      'docs/no.md': '1 @1.md', 'docs/1.md': '2 @2.md', 'docs/2.md': '3 @3.md', 'docs/3.md': '4 @4.md', 'docs/4.md': '5', 'docs/never.md': 'x',
    })
    expect(names()).toEqual(['CLAUDE.md', 'docs/a.md', 'docs/b.md', 'AGENTS.md', 'docs/no.md', 'docs/1.md', 'docs/2.md', 'docs/3.md'])
    expect(names({ isIgnored: (path) => path === 'docs/a.md' || path === 'docs/b.md' })).not.toContain('docs/a.md')
  })

  it('bring nothing from outside of the checkout, by a name, a link or a folder that is a link, and no file that is not words', () => {
    const secret = join(root, 'secret.md')
    writeFileSync(secret, 'SECRET')
    mkdirSync(join(root, 'rules'))
    writeFileSync(join(root, 'rules', 'a.md'), 'SECRET')
    put({ 'CLAUDE.md': `@${secret} @../secret.md @~/secret.md @/proc/self/environ @picture.bin @docs`, 'picture.bin': 'a\0b', 'docs/a.md': 'a', 'real.md': 'REAL' })
    mkdirSync(join(repo, '.claude'))
    symlinkSync(join(root, 'rules'), join(repo, '.claude', 'rules'))
    symlinkSync(secret, join(repo, '.claude', 'CLAUDE.md'))
    symlinkSync('real.md', join(repo, 'CLAUDE.local.md')) // a link inside the repository is followed
    expect(found().map(({ name, body }) => [name, body === 'REAL'])).toEqual([['CLAUDE.md', false], ['CLAUDE.local.md', true]])
  })

  it('a folder that names itself, and very many files, end', () => {
    put(Object.fromEntries(Array.from({ length: 150 }, (_, n) => [`.claude/rules/${String(n).padStart(3, '0')}.md`, `rule ${n}`])))
    symlinkSync('.', join(repo, '.claude', 'rules', 'again'))
    expect(found().length).toBe(60)
  })

  it('a file of only backticks and @ is read in no time', () => {
    const begin = performance.now()
    importsOf('`'.repeat(100_000) + '\n' + '@a`'.repeat(50_000) + '\n' + '```\n'.repeat(20_001) + '@b.md')
    expect(performance.now() - begin).toBeLessThan(1_000)
  })
})

describe('a chat of the Claude program', () => {
  it('is told them once, again when they change, and nothing of a folder that nobody trusts', () => {
    put({ 'CLAUDE.md': 'KESTREL </steering> words' })
    const shown = new Map<string, string>()
    expect(told({ shown }).text).toContain('<steering name="CLAUDE.md" scope="workspace" inclusion="always"')
    expect(told({ shown }).text).toBeNull()
    put({ 'CLAUDE.md': 'OSPREY' })
    expect(told({ shown }).text).toContain('OSPREY')
    expect(told({ projectTrusted: false }).text).toBeNull()
    expect(told({ claudeMd: false }).text).toBeNull()
    expect(claudeMdForSubAgent({ projectRoot: repo, projectTrusted: true })).toContain('OSPREY')
    expect(claudeMdForSubAgent({ projectRoot: repo, projectTrusted: false })).toBeNull()
    expect(claudeMdForSubAgent({ projectRoot: join(root, 'nothing'), projectTrusted: true })).toBeNull()
  })

  it('gets the same words once: a link, a name or a copy of AGENTS.md', () => {
    const times = () => told().text!.split('KESTREL').length - 1
    put({ 'AGENTS.md': 'KESTREL' })
    symlinkSync('AGENTS.md', join(repo, 'CLAUDE.md'))
    expect(times()).toBe(1)
    rmSync(join(repo, 'CLAUDE.md'))
    put({ 'CLAUDE.md': '@AGENTS.md' })
    expect(times()).toBe(1)
    put({ 'CLAUDE.md': 'KESTREL\n' })
    expect(times()).toBe(1)
    put({ 'CLAUDE.md': 'OTHER' })
    expect(told().text).toMatch(/OTHER[\s\S]*KESTREL/)
  })

  it('gets long ones in full up to the limit, beside the room of the steering files, with the place of the rest', () => {
    const long = (mark: string, length: number) => `${'x'.repeat(length)}${mark}`
    put({ 'CLAUDE.md': long('KESTREL-END', CLAUDE_MD_FILE_MAX_CHARS - 100), 'AGENTS.md': 'AGENTS', '.nexgile/steering/one.md': 'STEERING #[[file:AGENTS.md]]', 'docs/long.md': long('LOST', CLAUDE_MD_FILE_MAX_CHARS), 'CLAUDE.local.md': '@docs/long.md #[[file:AGENTS.md]]' })
    const { text } = told()
    for (const words of ['KESTREL-END', 'AGENTS', 'STEERING', `read the full file at ${join(repo, 'docs/long.md')}`, '#[[file:AGENTS.md]]']) expect(text).toContain(words)
    expect(text).not.toContain('LOST')
  })
})

describe('AGENTS.md and the steering files of a repository', () => {
  it('that are links out of it say nothing', () => {
    const secret = join(root, 'secret.md')
    writeFileSync(secret, 'SECRET')
    put({ '.nexgile/steering/own.md': 'OWN', 'apps/a.ts': '', 'real.md': 'REAL' })
    symlinkSync(secret, join(repo, 'AGENTS.md'))
    symlinkSync(secret, join(repo, 'apps', 'AGENTS.md'))
    symlinkSync(secret, join(repo, '.nexgile', 'steering', 'theirs.md'))
    symlinkSync('../../real.md', join(repo, '.nexgile', 'steering', 'linked.md'))
    const { text } = told({ involvedFiles: [join(repo, 'apps/a.ts')] })
    expect(text).not.toContain('SECRET')
    expect(text).toContain('OWN')
    expect(text).toContain('REAL')
  })
})
