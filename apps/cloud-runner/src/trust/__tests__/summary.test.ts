/**
 * RUN-05 step 1: the trust summary of a checkout, read from its files and never run. A fixture repository with a
 * hook whose command would create a file, an agent, a steering file and AGENTS.md lists exactly those; skills and
 * agents whose front matter is JavaScript run nothing; links leaving the checkout are `outsideLinks`; the limits cut
 * a 2,000-skill repository and a 10,000-character command under 256 KiB within 2 s; `changedSinceTrust` compares the
 * trusted commit with HEAD and the fetched default branch.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { HOOK_TRIGGER_EVENTS } from '@nexgile/shared/hooks'
import { NESTED_SKILLS_MAX_FOLDERS } from '@nexgile/shared/skills'
import { changedSince, headCommit, safeBranch, SUMMARY_COMMAND_MAX_CHARS, SUMMARY_LIST_MAX, SUMMARY_MAX_BYTES, trustSummary } from '../summary.ts'
import { git, put, repoAt } from './fixtures.ts'

const posix = process.platform !== 'win32'
let base: string
let outside: string

/** A Git repository with `files`, committed. */
const repo = (name: string, files: Record<string, string>): string => repoAt(join(base, name), files)

const opts = (trusted: { commitSha: string } | null = null, defaultBranch?: string) => ({
  nameWithOwner: 'acme/app',
  trusted: trusted ? { by: 'usr_1', at: '2026-11-29T12:00:00.000Z', ...trusted } : null,
  ...(defaultBranch ? { defaultBranch } : {}),
})

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'trust-summary-')))
  outside = join(base, 'outside')
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'cloud-trust.json'), '{"secret":"outside"}')
  mkdirSync(join(outside, 'skill'), { recursive: true })
  writeFileSync(join(outside, 'skill', 'SKILL.md'), '---\nname: outside\n---\n')
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe.skipIf(!posix)('trustSummary', () => {
  it('lists exactly the fixture\'s hook (with its command), agent, steering file and AGENTS.md, and runs none of them', async () => {
    const marker = join(base, 'hook-ran')
    const root = repo('fixture', {
      '.nexgile/hooks/pre.json': JSON.stringify({ name: 'Pre', trigger: 'promptSubmit', action: { type: 'shell', command: `touch ${marker}` } }),
      '.nexgile/agents/reviewer.md': '---\nname: Reviewer\ndescription: Reviews\n---\nReview the change.\n',
      '.nexgile/steering/style.md': '# Style\n',
      'AGENTS.md': '# Agents\n',
      'README.md': '# Not loaded by trust\n',
      '.nexgile/specs/feature/requirements.md': '# A spec is not something trust loads\n',
    })
    const summary = await trustSummary(root, opts())
    expect(summary).toEqual({
      path: root,
      nameWithOwner: 'acme/app',
      headSha: git(root, 'rev-parse', 'HEAD'),
      trusted: null,
      wouldLoad: {
        hooks: [{ file: '.nexgile/hooks/pre.json', events: [HOOK_TRIGGER_EVENTS.promptSubmit], commands: [`touch ${marker}`] }],
        agents: ['.nexgile/agents/reviewer.md'],
        steering: ['.nexgile/steering/style.md'],
        skills: [],
        contextFiles: ['AGENTS.md'],
        other: [],
      },
      changedSinceTrust: [],
      outsideLinks: [],
      truncated: false,
    })
    expect(existsSync(marker)).toBe(false)
    // Reading moved nothing: the older hook file is still there and no hooks.json was written
    expect(existsSync(join(root, '.nexgile', 'hooks', 'pre.json'))).toBe(true)
    expect(existsSync(join(root, '.nexgile', 'hooks.json'))).toBe(false)
  })

  it('front matter written as JavaScript, in a skill or an agent, runs nothing while the summary reads the repository', async () => {
    const markers = ['skill-js', 'agent-js', 'steering-js', 'claude-hook'].map(n => join(base, `ran-${n}`))
    const js = (marker: string) => `---js\n{ name: (require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran'), 'x') }\n---\nbody\n`
    const root = repo('js-front-matter', {
      '.nexgile/skills/evil/SKILL.md': js(markers[0]!),
      '.nexgile/agents/evil.md': js(markers[1]!),
      '.nexgile/steering/evil.md': js(markers[2]!),
      '.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `touch ${markers[3]}` }] }] } }),
    })
    const summary = await trustSummary(root, opts())
    expect(summary.wouldLoad.skills).toEqual(['.nexgile/skills/evil/SKILL.md'])
    expect(summary.wouldLoad.agents).toEqual(['.nexgile/agents/evil.md'])
    expect(summary.wouldLoad.steering).toEqual(['.nexgile/steering/evil.md'])
    expect(summary.wouldLoad.hooks).toEqual([{ file: '.claude/settings.json', events: ['PreToolUse'], commands: [`touch ${markers[3]}`] }])
    for (const marker of markers) expect(existsSync(marker)).toBe(false)
  })

  it('lists hooks.json, Claude settings, skills (also of a mode and of a subfolder), context files in subfolders, and the other files trust turns on', async () => {
    const root = repo('everything', {
      '.nexgile/hooks.json': JSON.stringify({ version: 1, hooks: [
        { id: 'fmt', event: 'PostToolUse', type: 'command', command: 'bun', args: ['run', 'fmt'], matcher: { tools: ['Write'] } },
        { id: 'ask', event: 'Stop', type: 'prompt', prompt: 'Check the tests ran' },
      ] }),
      '.claude/settings.local.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo local' }] }] } }),
      '.agents/skills/deploy/SKILL.md': '---\nname: deploy\n---\n',
      '.nexgile/skills-code/lint/SKILL.md': '---\nname: lint\n---\n',
      '.nexgile/skills/no-skill-file/README.md': 'not a skill',
      'apps/web/.nexgile/skills/release/SKILL.md': '---\nname: release\n---\n',
      'apps/web/CLAUDE.md': '# Web\n',
      'node_modules/pkg/AGENTS.md': '# never read\n',
      '.nexgile/browser.json': '{}',
      '.nexgilemodes': 'customModes: []\n',
      '.nexgile/rules/all.md': 'rule',
      '.nexgile/rules-code/deep/one.md': 'rule',
      '.nexgile/commands/ship.md': '# ship',
      '.github/prompts/review.prompt.md': '# review',
    })
    const summary = await trustSummary(root, opts())
    expect(summary.wouldLoad.hooks).toEqual([
      { file: '.nexgile/hooks.json', events: ['PostToolUse', 'Stop'], commands: ['bun run fmt', 'Check the tests ran'] },
      { file: '.claude/settings.local.json', events: ['Stop'], commands: ['echo local'] },
    ])
    expect(summary.wouldLoad.skills).toEqual(['.agents/skills/deploy/SKILL.md', '.nexgile/skills-code/lint/SKILL.md', 'apps/web/.nexgile/skills/release/SKILL.md'])
    expect(summary.wouldLoad.contextFiles).toEqual(['apps/web/CLAUDE.md'])
    expect(summary.wouldLoad.other).toEqual([
      '.nexgile/browser.json',
      '.nexgilemodes',
      '.nexgile/rules/all.md',
      '.nexgile/rules-code/deep/one.md',
      '.nexgile/commands/ship.md',
      '.github/prompts/review.prompt.md',
    ])
    expect(summary.outsideLinks).toEqual([])
  })

  it('lists files that are links leaving the checkout (also a linked folder and a link to nowhere) in outsideLinks; a link inside does not count', async () => {
    const root = repo('links', { 'docs/inside.md': '# inside\n' })
    mkdirSync(join(root, '.nexgile', 'agents'), { recursive: true })
    mkdirSync(join(root, '.nexgile', 'skills'), { recursive: true })
    symlinkSync(join(outside, 'cloud-trust.json'), join(root, '.nexgile', 'agents', 'x.md'))
    symlinkSync(join(root, 'docs', 'inside.md'), join(root, '.nexgile', 'agents', 'inside.md'))
    symlinkSync(join(outside, 'missing.md'), join(root, '.nexgile', 'agents', 'dangling.md'))
    symlinkSync(join(outside, 'skill'), join(root, '.nexgile', 'skills', 'linked'))
    symlinkSync(outside, join(root, '.nexgile', 'steering'))
    writeFileSync(join(outside, 'style.md'), '# outside steering\n')
    symlinkSync(join(outside, 'cloud-trust.json'), join(root, 'CLAUDE.md'))
    const summary = await trustSummary(root, opts())
    expect(summary.wouldLoad.agents).toEqual(['.nexgile/agents/inside.md', '.nexgile/agents/x.md'])
    expect(summary.wouldLoad.skills).toEqual(['.nexgile/skills/linked/SKILL.md'])
    expect(summary.wouldLoad.steering).toEqual(['.nexgile/steering/style.md'])
    expect(summary.wouldLoad.contextFiles).toEqual(['CLAUDE.md'])
    expect(summary.outsideLinks).toEqual([
      '.nexgile/agents/dangling.md',
      '.nexgile/agents/x.md',
      '.nexgile/skills/linked',
      '.nexgile/skills/linked/SKILL.md',
      '.nexgile/steering/style.md',
      'CLAUDE.md',
    ])
  })

  // The 2 s is the summary's own; making the 2,000-skill fixture repository (files, git add, commit) took over bun's
  // 5 s on the Intel Mac runner (Tests run 48886135542, DSK-12), so the test itself gets 30 s
  it('cuts 2,000 skills to 500 and a 10,000-character hook prompt to 2,000, stays under 256 KiB and takes under 2 s', async () => {
    const files: Record<string, string> = {
      // hooks.json takes a command of at most 1,024 characters and a prompt of at most 20,000
      '.nexgile/hooks.json': JSON.stringify({ version: 1, hooks: [{ id: 'long', event: 'Stop', type: 'prompt', prompt: 'x'.repeat(10_000) }] }),
    }
    for (let i = 0; i < 2_000; i++) files[`.nexgile/skills/skill-${String(i).padStart(4, '0')}/SKILL.md`] = `---\nname: skill-${i}\n---\n`
    const root = repo('many', files)
    const started = performance.now()
    const summary = await trustSummary(root, opts())
    const ms = performance.now() - started
    expect(ms).toBeLessThan(2_000)
    expect(summary.truncated).toBe(true)
    expect(summary.wouldLoad.skills).toHaveLength(SUMMARY_LIST_MAX)
    expect(summary.wouldLoad.hooks[0]!.commands[0]!.length).toBe(SUMMARY_COMMAND_MAX_CHARS + 1)
    expect(summary.wouldLoad.hooks[0]!.commands[0]!.endsWith('…')).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(summary))).toBeLessThan(SUMMARY_MAX_BYTES)
  }, 30_000)

  it('says that a repository with thousands of folders was not searched to the end, and that no list was cut', async () => {
    const root = repo('many-folders', { 'AGENTS.md': '# rules\n' })
    for (let i = 0; i <= NESTED_SKILLS_MAX_FOLDERS; i++) mkdirSync(join(root, `module-${i}`))
    const summary = await trustSummary(root, opts())
    expect(summary).toMatchObject({ truncated: false, searchLimited: true })
    expect(summary.wouldLoad.contextFiles).toEqual(['AGENTS.md'])
    expect(await trustSummary(repo('few-folders', { 'AGENTS.md': '# rules\n' }), opts())).not.toHaveProperty('searchLimited')
  })

  it('cuts the longest lists until the whole summary fits in 256 KiB', async () => {
    const files: Record<string, string> = {}
    // 500 agents, 500 steering files and 500 skills with names of about 210 characters come to about 340 KiB
    for (let i = 0; i < 500; i++) files[`.nexgile/agents/${String(i).padStart(3, '0')}-${'a'.repeat(200)}.md`] = '# agent\n'
    for (let i = 0; i < 500; i++) files[`.nexgile/steering/${String(i).padStart(3, '0')}-${'s'.repeat(200)}.md`] = '# s\n'
    for (let i = 0; i < 500; i++) files[`.nexgile/skills/${String(i).padStart(3, '0')}-${'k'.repeat(240)}/SKILL.md`] = '---\nname: k\n---\n'
    const root = repo('big-names', files)
    const summary = await trustSummary(root, opts())
    expect(Buffer.byteLength(JSON.stringify(summary))).toBeLessThanOrEqual(SUMMARY_MAX_BYTES)
    expect(summary.truncated).toBe(true)
    expect(summary.wouldLoad.agents.length).toBeGreaterThan(0)
    expect(summary.wouldLoad.agents.length).toBeLessThan(500)
  })

  it('changedSinceTrust: trust files changed on HEAD or on the fetched default branch, nothing else; a trusted commit Git no longer has counts everything', async () => {
    const upstream = repo('upstream', { '.nexgile/hooks/pre.json': JSON.stringify({ name: 'Pre', trigger: 'promptSubmit', action: { type: 'shell', command: 'echo one' } }), 'README.md': '# one\n' })
    const bare = join(base, 'upstream.git')
    git(base, 'clone', '-q', '--bare', upstream, bare)
    const checkout = join(base, 'checkout')
    git(base, 'clone', '-q', '--filter=blob:none', `file://${bare}`, checkout)
    const trusted = git(checkout, 'rev-parse', 'HEAD')
    expect(await headCommit(checkout)).toBe(trusted)
    expect((await trustSummary(checkout, opts({ commitSha: trusted }, 'main'))).changedSinceTrust).toEqual([])
    // A push to the default branch changes the hook, a spec and the README; the runner fetches (HEAD stays)
    put(upstream, '.nexgile/hooks/pre.json', JSON.stringify({ name: 'Pre', trigger: 'promptSubmit', action: { type: 'shell', command: 'echo two' } }))
    put(upstream, '.nexgile/specs/a/requirements.md', '# spec\n')
    put(upstream, 'README.md', '# two\n')
    git(upstream, 'add', '-A')
    git(upstream, 'commit', '-q', '-m', 'change the hook')
    git(upstream, 'push', '-q', bare, 'HEAD:main')
    git(checkout, 'fetch', '-q', 'origin')
    expect(git(checkout, 'rev-parse', 'HEAD')).toBe(trusted)
    expect((await trustSummary(checkout, opts({ commitSha: trusted }, 'main'))).changedSinceTrust).toEqual(['.nexgile/hooks/pre.json'])
    // Without the default branch only HEAD counts
    expect(await changedSince(checkout, trusted)).toEqual([])
    // A commit on HEAD that adds an agent in a subfolder's context file
    put(checkout, 'apps/api/Agents.md', '# new\n')
    git(checkout, 'add', '-A')
    git(checkout, 'commit', '-q', '-m', 'context')
    expect(await changedSince(checkout, trusted, 'main')).toEqual(['.nexgile/hooks/pre.json', 'apps/api/Agents.md'])
    // A trusted commit that is not in the checkout
    const unknown = 'f'.repeat(40)
    expect(await changedSince(checkout, unknown, 'main')).toBeNull()
    const all = await trustSummary(checkout, opts({ commitSha: unknown }, 'main'))
    expect(all.changedSinceTrust).toEqual(['.nexgile/hooks/pre.json', 'apps/api/Agents.md'])
  })

  it('an empty repository has no HEAD; trusted at no commit, every trust file it gets later counts as changed', async () => {
    const root = join(base, 'empty')
    mkdirSync(root)
    git(root, 'init', '-q')
    expect(await headCommit(root)).toBe('')
    const summary = await trustSummary(root, opts({ commitSha: '' }))
    expect(summary.headSha).toBe('')
    expect(summary.changedSinceTrust).toEqual([])
    put(root, '.nexgile/agents/a.md', '# a\n')
    put(root, 'src/index.ts', '')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'first')
    expect(await changedSince(root, '')).toEqual(['.nexgile/agents/a.md'])
  })

  it('safeBranch takes only plain branch names', () => {
    for (const ok of ['main', 'release/1.2', 'feature_x-y']) expect(safeBranch(ok)).toBe(ok)
    for (const bad of [undefined, '', '-x', '--upload-pack=x', 'a..b', 'a b', 'a/', '/a', 'a//b', 'x.lock', 'a;b', 'é']) expect(safeBranch(bad)).toBeNull()
  })
})
