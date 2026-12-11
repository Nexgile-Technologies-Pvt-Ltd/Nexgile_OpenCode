/**
 * FND-05 (#440): the agent-facing resources stay in packages/agent-resources/resources/. Fails when one of
 * them comes back at apps/electron/resources/ (an upstream merge, a copy-paste) or a file outside the
 * top-level docs/ folder and the spec editor's recorded corpus names its old path. The rules are
 * scripts/build/agent-resources-location.ts.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync } from 'fs'
import { join } from 'path'
import { AGENT_RESOURCE_FOLDERS, AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import {
  ALLOWED_REFERENCE_FOLDERS,
  MOVED_RESOURCE_ENTRIES,
  NEW_RESOURCES_PREFIX,
  OLD_RESOURCES_PREFIX,
  findResourceLocationProblems,
  oldPathGrepPattern,
  oldPathPattern,
} from '../build/agent-resources-location.ts'
import { REPO_ROOT } from '../build/resource-copy.ts'

/**
 * Fixture paths are built from OLD (`apps/electron/resources/`) so this file never names an old path
 * itself: the repository check below greps every tracked file, this one included.
 */
const OLD = OLD_RESOURCES_PREFIX
/** The old folder's path parts followed by `entry`: apps, electron, resources, entry */
const oldParts = (entry: string) => [...OLD.split('/').filter(Boolean), entry]
/** `'a', 'b'` from parts */
const quotedParts = (parts: string[], quote = "'", sep = ', ') => parts.map(part => `${quote}${part}${quote}`).join(sep)

/** A package listing that has every moved entry */
const FULL_PACKAGE = MOVED_RESOURCE_ENTRIES.map(entry =>
  entry.endsWith('.json') ? `${NEW_RESOURCES_PREFIX}${entry}` : `${NEW_RESOURCES_PREFIX}${entry}/file`,
)
const DESKTOP_ONLY = [`${OLD}bin/pdf-tool`, `${OLD}release-notes/0.15.11.md`, `${OLD}icon.png`]

describe('findResourceLocationProblems (fixtures)', () => {
  it('finds nothing in a clean layout', () => {
    expect(findResourceLocationProblems({ packageListing: FULL_PACKAGE, electronListing: DESKTOP_ONLY, grepHits: [] })).toEqual([])
  })

  it('reports a file listed at the old path', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: [...DESKTOP_ONLY, `${OLD}docs/x.md`],
      grepHits: [],
    })
    expect(problems).toEqual([
      {
        kind: 'old-path-file',
        entry: 'docs',
        file: `${OLD}docs/x.md`,
        message: `${OLD}docs/x.md is at the old path: docs belongs in packages/agent-resources/resources/docs`,
      },
    ])
  })

  it('allows a hit in the top-level docs/ folder', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: DESKTOP_ONLY,
      grepHits: [`docs/plan.md:12:the docs moved from ${OLD}docs/ in FND-05`],
    })
    expect(problems).toEqual([])
  })

  it('allows a hit in the spec editor\'s recorded corpus, and only there in that package', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: DESKTOP_ONLY,
      grepHits: [
        `packages/spec-editor/src/__fixtures__/corpus/steering-draft-tech/steering.md:32:- \`test:doc-tools\`: \`python3 -m unittest ${OLD.split('/').join('.')}scripts.tests.test_pdf_tool_smoke\``,
        `packages/spec-editor/src/codec.ts:9:const TOOLS = '${OLD}scripts'`,
        `packages/spec-editor/src/__fixtures__/other/x.md:1:${OLD}docs`,
      ],
    })
    expect(problems.map(problem => problem.file)).toEqual(['packages/spec-editor/src/codec.ts', 'packages/spec-editor/src/__fixtures__/other/x.md'])
    expect(ALLOWED_REFERENCE_FOLDERS).toEqual(['docs/', 'packages/spec-editor/src/__fixtures__/corpus/'])
  })

  it('reports a hit in scripts/foo.ts with its file and line', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: DESKTOP_ONLY,
      grepHits: [`scripts/foo.ts:3:const DOCS = '${OLD}docs'`],
    })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ kind: 'old-path-reference', entry: 'docs', file: 'scripts/foo.ts', line: 3 })
    expect(problems[0]!.message).toBe(
      `scripts/foo.ts:3 names the old path of docs (${OLD}docs); use packages/agent-resources/resources/docs (AGENT_RESOURCES_ROOT in code)`,
    )
  })

  it('reports the old path built from parts, in TypeScript, Python, a module path and Windows form', () => {
    const hits = [
      `a.ts:1:join(REPO, ${quotedParts(oldParts('docs'))})`,
      `b.py:2:SCRIPTS = ROOT / ${quotedParts(oldParts('scripts'), '"', ' / ')}`,
      `c.md:3:python3 -m unittest ${[...oldParts('scripts'), 'tests'].join('.')}`,
      `d.ps1:4:${oldParts('tool-icons').join('\\')}\\x.png`,
      `e.ts:5:join(ROOT, ${quotedParts(oldParts('config-defaults.json'), '"')})`,
    ]
    const problems = findResourceLocationProblems({ packageListing: FULL_PACKAGE, electronListing: [], grepHits: hits })
    expect(problems.map(problem => `${problem.file}:${problem.entry}`)).toEqual([
      'a.ts:docs',
      'b.py:scripts',
      'c.md:scripts',
      'd.ps1:tool-icons',
      'e.ts:config-defaults.json',
    ])
  })

  it('reports a moved entry missing from the package', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE.filter(path => !path.includes('/skills/')),
      electronListing: DESKTOP_ONLY,
      grepHits: [],
    })
    expect(problems).toEqual([{ kind: 'missing', entry: 'skills', message: 'packages/agent-resources/resources/skills is missing' }])
  })

  it('reports config-defaults.json at the old path and missing from the package', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE.filter(path => !path.endsWith('config-defaults.json')),
      electronListing: [`${OLD}config-defaults.json`],
      grepHits: [],
    })
    expect(problems.map(problem => [problem.kind, problem.entry])).toEqual([
      ['missing', 'config-defaults.json'],
      ['old-path-file', 'config-defaults.json'],
    ])
  })

  it('leaves the folders that stay in apps/electron/resources alone, in listings and in references', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: DESKTOP_ONLY,
      grepHits: [
        `packages/shared/src/release-notes/index.ts:7: * Source content lives in ${OLD}release-notes/*.md.`,
        `x.py:10:BIN_DIR = REPO_ROOT / ${quotedParts(oldParts('bin'), '"', ' / ')}`,
        `y.ts:1:join(dir, 'dist', 'resources', 'docs')`,
      ],
    })
    expect(problems).toEqual([])
  })

  it('does not take a longer name for a moved one (scripts-old, docs2)', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: [`${OLD}scripts-old/a.py`, `${OLD}docs2/a.md`],
      grepHits: [`scripts/a.ts:1:${OLD}scripts-old/a.py`, `scripts/b.ts:2:${OLD}docs2`],
    })
    expect(problems).toEqual([])
  })

  it('matches names without case, as a macOS or Windows checkout would', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: [`${OLD}Themes/dark.json`],
      grepHits: [`scripts/c.ts:9:join(root, "${OLD}Themes")`],
    })
    expect(problems.map(problem => [problem.kind, problem.entry])).toEqual([
      ['old-path-file', 'themes'],
      ['old-path-reference', 'themes'],
    ])
  })

  it('reads file names that contain colons and skips lines that are not grep hits', () => {
    const problems = findResourceLocationProblems({
      packageListing: FULL_PACKAGE,
      electronListing: [],
      grepHits: ['Binary file x matches', `scripts/a:b.ts:4:${OLD}skills/x`],
    })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ file: 'scripts/a:b.ts', line: 4, entry: 'skills' })
  })

  it('builds its patterns from AGENT_RESOURCE_FOLDERS and config-defaults.json', () => {
    expect(MOVED_RESOURCE_ENTRIES).toEqual([...AGENT_RESOURCE_FOLDERS, 'config-defaults.json'])
    expect(oldPathPattern().test(`${OLD}config-defaults.json`)).toBe(true)
    expect(oldPathPattern().test(`${OLD}config-defaultsXjson`)).toBe(false)
    for (const entry of MOVED_RESOURCE_ENTRIES) {
      expect(oldPathPattern().test(`${OLD}${entry}`), entry).toBe(true)
      expect(new RegExp(oldPathGrepPattern()).test(`${OLD}${entry}`), entry).toBe(true)
    }
  })
})

function git(args: string[]): { code: number; out: string } | undefined {
  try {
    const result = Bun.spawnSync(['git', ...args], { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe' })
    return { code: result.exitCode, out: result.stdout.toString() }
  } catch {
    return undefined
  }
}

const inGit = git(['rev-parse', '--is-inside-work-tree'])?.out.trim() === 'true'
if (!inGit) console.log('agent-resources-location: skipping the repository check (not a git checkout or git missing)')

describe('the repository', () => {
  it('has every moved entry in the package and none at the old path on disk', () => {
    expect(AGENT_RESOURCES_ROOT).toBe(join(REPO_ROOT, 'packages', 'agent-resources'))
    for (const entry of MOVED_RESOURCE_ENTRIES) {
      expect(existsSync(join(AGENT_RESOURCES_ROOT, 'resources', entry)), entry).toBe(true)
      expect(existsSync(join(REPO_ROOT, 'apps', 'electron', 'resources', entry)), entry).toBe(false)
    }
    // Every entry still in apps/electron/resources is desktop packaging
    const left = readdirSync(join(REPO_ROOT, 'apps', 'electron', 'resources'))
    expect(left.filter(name => MOVED_RESOURCE_ENTRIES.some(entry => entry.toLowerCase() === name.toLowerCase()))).toEqual([])
  })

  // git ls-files and git grep over the whole repository: past 5 s once on the shared macOS runner (main's Tests run
  // 48791720588)
  it.skipIf(!inGit)('finds no problem in the tracked files and git grep', () => {
    const listing = (folder: string) => git(['ls-files', '-z', '--', folder])!.out.split('\0').filter(Boolean)
    const packageListing = listing(NEW_RESOURCES_PREFIX)
    const electronListing = listing(OLD_RESOURCES_PREFIX)
    expect(packageListing.length).toBeGreaterThan(250)
    const grep = git(['grep', '-n', '-I', '-i', '-E', oldPathGrepPattern(), '--', '.'])!
    // 0: hits, 1: none; anything else is an error of git itself
    expect([0, 1]).toContain(grep.code)
    const grepHits = grep.out.split('\n').filter(Boolean)
    const problems = findResourceLocationProblems({ packageListing, electronListing, grepHits })
    expect(problems.map(problem => problem.message)).toEqual([])
  }, 30_000)
})
