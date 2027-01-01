/**
 * The pull request with the description that went well (MCH-4). It says what was tried, by the team's template where there is one (PRQ-11), and a person merges it.
 *
 * It may be called again after a break: the branch is told to `keep` before it is made, and one that is there with our text is ours.
 */
import type { EnvironmentProposalTry } from '@nexgile/platform-client'
import { DESCRIPTION_ROOM, fillTemplate, templatePath, type TemplateHost } from '@nexgile/shared/threads/pr-template'
import type { GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { type Connected, connected, entriesAt, headOf, SourceError, sourceErrorOf, textAt } from '../../wiki/source.ts'
import type { RepositoryRow } from '../../wiki/store.ts'
import { ENVIRONMENT_FILE } from '@nexgile/shared/environments'
import type { ProposalsEnv } from './env.ts'
import type { ProposalRow } from './store.ts'

export const PROPOSAL_BRANCH = 'nexgile/environment'
const BRANCHES_MAX = 50
const TEMPLATE_BYTES = 100_000

const slugOf = (folder: string): string => folder.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)

async function freeBranch(host: GitHostClient, ref: RepoRef, folder: string): Promise<string> {
  const name = [PROPOSAL_BRANCH, slugOf(folder)].filter(Boolean).join('-')
  for (let n = 1; n <= BRANCHES_MAX; n++) {
    const branch = n === 1 ? name : `${name}-${n}`
    if (!(await host.getBranchHead(ref, branch))) return branch
  }
  throw new SourceError('host_access')
}

/** A text of the repository or of the model on one line of Markdown, that makes no link, no mention and no code of its own. */
const plain = (text: string, most: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return (line.length > most ? `${line.slice(0, most - 1)}…` : line).replace(/([\\`*_[\]<>|~])/g, '\\$1').replace(/@/g, '@\u2060')
}
const duration = (seconds: number | null): string => (seconds === null ? '' : seconds < 90 ? ` in ${seconds} seconds` : ` in ${Math.round(seconds / 60)} minutes`)

/** What was tried, one line for each build. */
export const triedLines = (tries: ReadonlyArray<Pick<EnvironmentProposalTry, 'result' | 'message' | 'seconds' | 'changed'>>): string[] =>
  tries.map((t, i) => {
    const what = t.result === 'good' ? `went well${duration(t.seconds)}: every step and the check.` : `did not go well: ${plain(t.message ?? 'the build failed', 400)}`
    return `- Build ${i + 1}${i > 0 && t.changed ? ` (${plain(t.changed, 300)})` : ''} ${what}`
  })

export function describe(p: Pick<ProposalRow, 'tries' | 'reasons' | 'folder'>, path: string, provider: TemplateHost, template: string | null, branches: { source: string; target: string }): { title: string; body: string } {
  const title = `Describe the development environment${p.folder ? ` of ${p.folder}` : ''}`
  const summary = `\`${path}\` says what this ${p.folder ? 'folder' : 'repository'} needs to be worked on. Once this is merged, Nexgile installs it ahead, and new workspaces start with everything there.`
  const did = p.reasons.map((reason) => `- ${plain(reason, 300)}`).join('\n')
  const tests = triedLines(p.tries).join('\n')
  const opened = 'An agent wrote this file from what stands in the repository, because a person asked for it in Nexgile. Read it before you merge: its steps run in every build.'
  const filled = template === null ? undefined : fillTemplate(template, { summary, did, tests, opened, files: [path], sourceBranch: branches.source, targetBranch: branches.target, commits: [title] }, provider, DESCRIPTION_ROOM[provider])
  const own = [summary, ...(did ? [`### Why it says what it says\n\n${did}`] : []), `### How it was tried\n\n${tests}`, opened].join('\n\n')
  return { title, body: (filled ?? own).slice(0, DESCRIPTION_ROOM[provider]) }
}

/** Null when the repository says the same by now. `keep` writes the branch down; it throws when the proposal is another worker's. */
export async function openPullRequest(env: Pick<ProposalsEnv, 'sources' | 'writeHost'>, orgId: string, repository: RepositoryRow, p: ProposalRow, keep: (branch: string | null) => Promise<void>): Promise<{ number: number; url: string } | null> {
  const at: Connected = connected({ ...env.sources, host: env.writeHost }, orgId, repository)
  const { host, ref } = at
  const text = p.text!
  try {
    await host.assertCanWrite?.(ref)
    const base = repository.defaultBranch!
    const head = await headOf(at)
    const entries = (await entriesAt(env.sources, at, head)).filter((entry) => entry.type === 'blob')
    const inFolder = p.folder === '' ? '' : `${p.folder}/`
    const yml = `${inFolder}${ENVIRONMENT_FILE.replace(/\.yaml$/, '.yml')}`
    const yaml = `${inFolder}${ENVIRONMENT_FILE}`
    const path = !entries.some((e) => e.path === yaml) && entries.some((e) => e.path === yml) ? yml : yaml
    if ((await textAt(at, head.commitSha, path, 200_000))?.text === text) return null

    let branch = p.prBranch
    let there = branch ? await host.getBranchHead(ref, branch) : null
    // somebody else's branch of the same name, made between our look and our commit
    if (there && (await textAt(at, there.commitSha, path, 200_000))?.text !== text) branch = there = null
    if (!branch) {
      branch = await freeBranch(host, ref, p.folder)
      await keep(branch)
    }
    const provider = repository.provider as TemplateHost
    const found = templatePath(entries.map((entry) => entry.path), provider, { target: base, title: 'Describe the development environment' })
    const template = found ? ((await textAt(at, head.commitSha, found.path, TEMPLATE_BYTES))?.text ?? null) : null
    const { title, body } = describe(p, path, provider, template, { source: branch, target: base })
    if (!there) {
      const roots = [path.slice(0, path.lastIndexOf('/'))]
      const { commitSha } = await host.createCommit(ref, { parentSha: head.commitSha, baseTreeSha: head.treeSha, files: [{ path, content: text }], deleted: [], message: title, branch, roots })
      if ((await host.getBranchHead(ref, branch))?.commitSha !== commitSha) await host.createBranch(ref, branch, commitSha)
    }
    return (await host.findOpenPullRequest(ref, branch, base)) ?? (await host.openPullRequest(ref, { head: branch, base, title, body }))
  } catch (err) {
    throw sourceErrorOf(err)
  }
}
