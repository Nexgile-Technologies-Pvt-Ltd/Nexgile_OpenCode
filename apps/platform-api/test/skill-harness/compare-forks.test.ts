/**
 * RPO-15 in the harness: a made-up product and three forks of it (`test/fakes/product-forks.ts`), from their code to the
 * differences that people read. Five things are really different; a formatter that ran over a whole fork, a folder and a function
 * that moved and other comments are none.
 *
 * The code is compared by what the job uses, the prompt is the job's own, and the model is a script that reads nothing but the
 * prompt: it knows what a few lines of code do, as a model does, and calls every other line that it is shown a difference of its
 * own. So this shows that the prompt has each difference with its lines on both sides, and nothing beside them. How well a real
 * model words them is not shown here.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { buildForkPrompt, parseForkReply, type ForkDifference } from '@nexgile/spec-model/fork-differences'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { TreeCache } from '../../src/specs/design-docs/tree-cache.ts'
import type { ProjectRepository } from '../../src/specs/design-docs/code-rules.ts'
import { beforeReader, compareCode, isRead, pairReader, sideAt, type ForkLookEnv } from '../../src/specs/product-forks/look.ts'
import { differencesOfCell } from '../../src/specs/product-forks/reading.ts'
import { InMemoryGitHostClient } from '../../src/specs/repo-sync/__tests__/memory-host.ts'
import { ALTSTADT, BEHIND, DIFFERENCES, FEATURES, FORKS, historyOf, scriptedModel, type MadeFork } from '../fakes/product-forks.ts'

const repository = (id: string): ProjectRepository =>
  ({ id, projectId: 'p', gitRepositoryId: `git-${id}`, installationId: null, provider: 'github', fullName: `kontor/${id}`, owner: 'kontor', name: id, cloneUrl: `https://github.test/kontor/${id}.git`, defaultBranch: 'main', specsRoot: 'specs', steeringRoot: '.agents', removed: false, codeFolders: [], codeAreas: [], codeRulesNote: false, codePage: null }) as unknown as ProjectRepository

/** A repository with this history; the same commits have the same ids in each. */
function hostWith(fork: MadeFork | null): InMemoryGitHostClient {
  const [first, ...rest] = historyOf(fork)
  const host = new InMemoryGitHostClient('main', first as Record<string, string>)
  for (const files of rest) host.push('main', files)
  return host
}

interface Cell {
  row: string
  verdict: string
  cause: string | null
  read: boolean
  found: ForkDifference[]
  prompt: string
}
const compared = new Map<string, { history: Awaited<ReturnType<typeof compareCode>>; cells: Cell[] }>()

beforeAll(async () => {
  const hosts = new Map<string, InMemoryGitHostClient>([['base', hostWith(null)], ...FORKS.map((f) => [f.name, hostWith(f)] as const)])
  const env = { host: (_org: string, repo: { id: string }) => hosts.get(repo.id)!, trees: new TreeCache(), codeRules: () => false, codeFiles: () => false, now: Date.now, logger: console } as unknown as ForkLookEnv
  const features = FEATURES.map((f) => ({ documentId: f.name, targets: new Set([f.folder]), evidence: new Set<string>() }))
  for (const { name } of FORKS) {
    const [base, fork] = [repository('base'), repository(name)]
    const seen = await compareCode(env, 'org', { project: { repositories: [base, fork], links: [], exportPaths: [] }, base, fork, features, areas: [] })
    if ('error' in seen) throw new Error('the files are not known')
    const sideOfBase = sideAt(env, 'org', base, seen.commits.base)
    const read = pairReader(sideOfBase, sideAt(env, 'org', fork, seen.commits.fork))
    const before = beforeReader(sideOfBase, seen.history.ancestor)
    const cells = await Promise.all(
      seen.cells.map(async ({ item, seen: s }): Promise<Cell> => {
        const cell = { row: item.documentId ?? `/${item.area}`, verdict: s.verdict, cause: s.cause, read: isRead(item, s), found: [] as ForkDifference[], prompt: '' }
        if (!cell.read) return cell
        const { files } = await differencesOfCell(await read(s.pairs), s, before)
        const described = FEATURES.find((f) => f.name === item.documentId)
        const feature = described ? { name: described.name, title: described.title, rules: parseFeatureRules(`# ${described.title}\n\n## Requirements\n\n${described.rules.map((r) => `- ${r}`).join('\n')}\n`) } : null
        const input = { feature, behind: seen.history.behind, files }
        const { prompt } = buildForkPrompt(input)
        return { ...cell, prompt, found: parseForkReply(scriptedModel(prompt), input)! }
      }),
    )
    compared.set(name, { history: seen, cells })
  }
})

describe('a product and three forks of it', () => {
  test('the five real differences, each where it is, and nothing else', () => {
    const different = [...compared].flatMap(([fork, { cells }]) => cells.filter((c) => c.verdict !== 'same').map(({ row, verdict, cause }) => ({ fork, row, verdict, cause })))
    const expected = DIFFERENCES.map(({ fork, row, verdict, cause }) => ({ fork, row, verdict, cause }))
    const sorted = (rows: ReadonlyArray<{ fork: string; row: string }>) => [...rows].sort((a, b) => (`${a.fork} ${a.row}` < `${b.fork} ${b.row}` ? -1 : 1))
    expect(sorted(different)).toEqual(sorted(expected))
    // what the agent finds in them: one thing each, and the fifth is missing as a whole
    expect(Object.fromEntries([...compared].map(([fork, { cells }]) => [fork, cells.flatMap((c) => c.found.map((d) => `${c.row}: ${d.kind}: ${d.title}`))]))).toEqual({
      Nordwind: ['refunds: different: Lower limit for refunds'],
      Südhafen: ['invoices: only: Export for DATEV', 'reports: missing: Monthly report', '/src/session: different: Longer session'],
      Altstadt: [],
    })
  })

  test('each difference names its lines in both repositories, wherever the fork keeps them', () => {
    const found = (fork: string, row: string) => compared.get(fork)!.cells.find((c) => c.row === row)!.found[0]!
    expect(found('Nordwind', 'refunds')).toMatchObject({
      base: { says: 'A refund over 500 EUR waits for a manager.', code: { path: 'src/refunds/refund.ts', from: 9, to: 10 } },
      fork: { says: 'A refund over 200 EUR waits for a manager.', code: { path: 'src/refunds/refund.ts', from: 11, to: 13 } },
    })
    expect(found('Südhafen', '/src/session')).toMatchObject({ base: { code: { path: 'src/session/session.ts', from: 1, to: 1 } }, fork: { says: 'A session ends after 8 * 60 minutes.', code: { from: 1, to: 1 } } })
    expect(found('Südhafen', 'invoices')).toMatchObject({ base: { says: null, code: null }, fork: { code: { path: 'src/invoices/datev.ts' } } })
  })

  test('a fork 2,000 commits behind says so, and what it never had is not called removed', () => {
    const { history, cells } = compared.get(ALTSTADT.name)!
    expect(history).toMatchObject({ history: { state: 'common', behind: BEHIND, ahead: 1 } })
    expect(cells.find((c) => c.row === 'card-payments')).toMatchObject({ verdict: 'missing', cause: 'base', read: false })
    expect(cells.filter((c) => c.read)).toEqual([])
  })

  test('the prompt says who changed what, and holds nothing of what only looks different', () => {
    const { prompt } = compared.get('Nordwind')!.cells.find((c) => c.row === 'refunds')!
    expect(prompt).toContain('### src/refunds/refund.ts (changed by the fork)')
    expect(prompt).not.toContain('src/refunds/mail.ts')
    expect(prompt.split('\n').filter((l) => /^[ \d]{13} (base|fork) \| /.test(l))).toHaveLength(4)
  })
})
