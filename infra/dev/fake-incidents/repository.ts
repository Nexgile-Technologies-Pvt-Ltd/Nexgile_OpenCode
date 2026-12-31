/**
 * The shop of a made-up incident as a repository of the fake GitHub: the program, and each change of the story as a merged pull request with its real times, so that `git log --since` and the
 * platform's "merged before" say the same. `publish` writes into the folder of the fake GitHub's repositories (`infra/.data/git`), as somebody who pushed.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitEnv } from '../fake-github/repos.ts'
import type { Change, Story } from './stories.ts'

export const SHOP = fileURLToPath(new URL('../fixtures/incidents-shop', import.meta.url))
const MINUTE = 60_000

/** The files of the shop with these changes in them, in `dir`. A change that no longer fits its file is a mistake in the story. */
export function apply(dir: string, change: Change): void {
  for (const [path, what] of Object.entries(change.files)) {
    const file = join(dir, path)
    if (typeof what === 'string') {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, what)
      continue
    }
    const before = readFileSync(file, 'utf8')
    if (before.split(what[0]).length !== 2) throw new Error(`#${change.number} does not fit ${path}`)
    writeFileSync(file, before.replace(what[0], () => what[1]))
  }
}

export interface Merged { number: number; title: string; body: string; head: string; author: string; createdAt: string; mergedAt: string; headSha: string; baseSha: string; mergeSha: string }
const NAMES: Record<string, [name: string, email: string]> = { 'acme-editor': ['Eddie Editor', 'editor@acme.test'], 'acme-member': ['Mia Member', 'member@acme.test'] }

/** Writes the history of the shop into the bare repository `bare`; answers its merged pull requests. */
export function writeHistory(story: Story, beganAt: number, bare: string): Merged[] {
  const dir = mkdtempSync(join(tmpdir(), 'made-up-shop-'))
  try {
    cpSync(SHOP, dir, { recursive: true })
    const at = (minute: number) => new Date(beganAt + minute * MINUTE).toISOString()
    const git = (args: string[], when: string, by: [string, string] = ['Workshop', 'workshop@acme.test'], cwd = dir) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv({ GIT_AUTHOR_NAME: by[0], GIT_AUTHOR_EMAIL: by[1], GIT_COMMITTER_NAME: by[0], GIT_COMMITTER_EMAIL: by[1], GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when }) }).toString().trim()
    const first = at(-30 * 1_440)
    git(['init', '--quiet', '--initial-branch=main'], first)
    git(['add', '--all'], first)
    git(['commit', '--quiet', '--message', 'The shop as it is today'], first)
    const merged = [...story.changes].sort((a, b) => a.mergedAt - b.mergedAt).map((change): Merged => {
      const head = change.title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/-$/, '')
      const [written, live] = [at(change.mergedAt - 50), at(change.mergedAt)]
      const baseSha = git(['rev-parse', 'HEAD'], live)
      git(['switch', '--quiet', '--create', head], written)
      apply(dir, change)
      git(['add', '--all'], written)
      git(['commit', '--quiet', '--message', `${change.title}\n\n${change.text}`], written, NAMES[change.by])
      const headSha = git(['rev-parse', 'HEAD'], written)
      git(['switch', '--quiet', 'main'], live)
      git(['merge', '--quiet', '--no-ff', '--message', `Merge pull request #${change.number} from ${head}\n\n${change.title}`, head], live, NAMES[change.by])
      return { number: change.number, title: change.title, body: change.text, head, author: change.by, createdAt: written, mergedAt: live, headSha, baseSha, mergeSha: git(['rev-parse', 'HEAD'], live) }
    })
    git(['fetch', '--quiet', '--force', dir, 'HEAD:refs/heads/main', ...merged.flatMap(({ number, headSha }) => [`${headSha}:refs/pull/${number}/head`])], first, undefined, bare)
    return merged
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Puts the shop with the changes of a story into `owner/name` of the running fake GitHub, which has it already (`/new` makes one). */
export async function publish(story: Story, beganAt: number, repository: string, { github = `http://127.0.0.1:${process.env.NEXGILE_DEV_GITHUB_PORT || 4110}`, gitRoot }: { github?: string; gitRoot: string }): Promise<Merged[]> {
  const bare = join(gitRoot, `${repository}.git`)
  if (!existsSync(bare)) throw new Error(`the fake GitHub has no repository ${repository}`)
  const merged = writeHistory(story, beganAt, bare)
  for (const one of merged) {
    const answer = await fetch(`${github}/_dev/pulls/${repository}/before`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(one) })
    if (answer.status !== 201) throw new Error(`the fake GitHub did not take #${one.number}: ${answer.status} ${await answer.text()}`)
  }
  return merged
}
