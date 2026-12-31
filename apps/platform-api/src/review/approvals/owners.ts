/**
 * Who owns a file by the CODEOWNERS file of the branch that a pull request goes into (PRQ-9). What has an owner there is never approved by a rule, so more counts as
 * owned here than at the code host: the files at all places are read, also one that the host would pass over for another, and a line that cannot be read makes the
 * whole answer unknown. Pure but for `ownersAt`.
 */
import { CODE_OWNERS_LIMITS, CODE_OWNERS_PLACES, CodeOwners, type CodeOwnersSyntax } from '@nexgile/shared/codebase-index/code-owners'
import { parsePathPattern, pathMatches, type PathPattern } from '@nexgile/shared/codebase-index/path-patterns'
import type { GitHostClient, GitTreeEntry, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { textOfSource } from '../../specs/repo-sync/files-once.ts'

const BITBUCKET_PLACE = '.bitbucket/CODEOWNERS'
export const OWNER_PLACES: readonly string[] = [...new Set([...CODE_OWNERS_PLACES.github, ...CODE_OWNERS_PLACES.gitlab, BITBUCKET_PLACE])]

export type OwnerOf = (path: string) => string | null

/**
 * Bitbucket's file (https://support.atlassian.com/bitbucket-cloud/docs/set-up-and-use-code-owners/): a pattern and its owners on a line; `@@@Group` makes a group and
 * `CODEOWNERS.` sets an option, `!` takes files out, which is not followed here. Null: a pattern that cannot be read.
 */
export function bitbucketOwners(text: string): OwnerOf | null {
  const rules: Array<{ pattern: PathPattern; said: string }> = []
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('@@@') || line.startsWith('!') || /^CODEOWNERS\./.test(line)) continue
    const quoted = /^"((?:[^"\\]|\\.)+)"/.exec(line)?.[1]?.replace(/\\(.)/g, '$1')
    const pattern = parsePathPattern(quoted ?? line.split(/[ \t]/)[0]!)
    if (!pattern || rules.length >= CODE_OWNERS_LIMITS.rules) return null
    rules.push({ pattern, said: line })
  }
  return (path) => {
    const names = path.split('/')
    return rules.some(({ pattern }) => names.some((_, i) => pathMatches(pattern, names.slice(0, i + 1), 0, i < names.length - 1))) ? BITBUCKET_PLACE : null
  }
}

function ownersIn(path: string, text: string, syntax: CodeOwnersSyntax): OwnerOf | null {
  if (path === BITBUCKET_PLACE) return bitbucketOwners(text)
  const owners = CodeOwners.parse(text, syntax)
  if (owners.file.notRead > 0) return null
  return (file) => owners.of(file)[0] ?? null
}

/** From the files at a commit; `entries`: what is at `OWNER_PLACES` there. Null: one of them cannot be read. */
export async function ownersAt(host: Pick<GitHostClient, 'readFileAt'>, ref: RepoRef, commit: string, entries: readonly GitTreeEntry[], syntax: CodeOwnersSyntax): Promise<OwnerOf | null> {
  const found: OwnerOf[] = []
  for (const place of OWNER_PLACES) {
    const entry = entries.find((e) => e.path === place)
    if (!entry || entry.type === 'tree') continue
    if (entry.type !== 'blob' || entry.mode === '120000') return null
    const file = await host.readFileAt(ref, commit, place, CODE_OWNERS_LIMITS.bytes)
    if (!file?.bytes) return null
    const owners = ownersIn(place, textOfSource(file.bytes), syntax)
    if (!owners) return null
    found.push(owners)
  }
  return (path) => {
    for (const of of found) {
      const owner = of(path)
      if (owner !== null) return owner
    }
    return null
  }
}
