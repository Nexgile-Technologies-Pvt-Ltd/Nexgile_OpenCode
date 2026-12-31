/** Which repository somebody means, as GitHub has it now: its name, its main branch, and whether anybody can still change it. */
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { filled, inAnswer, isText, textOrNull } from '../common.ts'
import type { FunctionParts } from '../index.ts'
import { type Asks, graph, loginOf, nameOf, type Repo, repoOf, wordOf } from './common.ts'

export interface Place {
  repo: Repo
  /** Null: nobody has written anything there yet. */
  main: string | null
  isArchived: boolean
  /** Of the repository, for a person. */
  link: string | null
  /** Whose account this is. */
  me: string | null
}
/** More that the same question asks: fields of the repository, and the variables in them, as `$ref: String!`. */
interface More {
  fields: string
  takes?: string
  values?: JsonObject
}

/** One question for all of it. GitHub finds a repository under its old name too, and says the new one. */
export async function placeOf({ ask, note }: Asks & Partial<Pick<FunctionParts, 'note'>>, named: Repo, { fields, takes = '', values = {} }: More = { fields: '' }): Promise<{ place: Place; found: JsonObject }> {
  const answer = await graph({ ask }, `query ($owner: String!, $name: String!${takes === '' ? '' : `, ${takes}`}) { viewer { login } repository(owner: $owner, name: $name) { nameWithOwner url isArchived defaultBranchRef { name }${fields === '' ? '' : ` ${fields}`} } }`, { ...named, ...values })
  const found = answer.repository as JsonObject
  const [before, now] = [nameOf(named), isText(found.nameWithOwner) ? found.nameWithOwner : nameOf(named)]
  if (before.toLowerCase() !== now.toLowerCase()) {
    if (repoOf(now).owner.toLowerCase() !== named.owner.toLowerCase()) throw new BadInput(`"${before}" belongs to somebody else now: it is called "${now}". Name it like this if it is the one that you mean.`)
    note?.(`"${before}" is called "${now}" now.`)
  }
  return { found, place: { repo: repoOf(now), main: wordOf(found.defaultBranchRef), isArchived: found.isArchived === true, link: textOrNull(found.url), me: loginOf(answer.viewer) } }
}
/** Before a change of the files. */
export function canBeChanged({ repo, isArchived }: Place): void {
  if (isArchived) throw new BadInput(`"${nameOf(repo)}" is archived, so nobody can change it. Somebody who looks after it can open it again.`)
}

/** `tree/agent/new-price`: each part by itself, so that a slash stays one. */
export const branchLink = ({ link }: Place, branch: string): string | null => filled`${link}/tree/${branch.split('/').map(encodeURIComponent).join('/')}`

/** The number of the commit behind something that Git knows: a tag with words of its own stands before the commit. Null: there is nothing, or it is no commit. */
export function commitBehind(value: Json | undefined): string | null {
  for (let one = value, steps = 0; isObject(one) && steps < 5; one = one.target, steps++) if (one.__typename === 'Commit') return inAnswer(one.oid, 'the number of a commit') as string
  return null
}
export const COMMIT_BEHIND = '__typename oid ... on Tag { target { __typename oid ... on Tag { target { __typename oid } } } }'

const COMMIT = /^[0-9a-f]{40}$/i
/** The commit that somebody has seen last. When the branch has moved on, nothing is changed. */
export function stillAt(branch: string, now: string, seen: Json | undefined): void {
  if (!isText(seen)) return
  if (!COMMIT.test(seen)) throw new BadInput('"lastCommit" has to be the whole number of a commit, with 40 signs.')
  if (seen.toLowerCase() !== now) throw new ChangedThere(`Somebody has written to "${branch}" since then: its last commit is ${now} now. Read what is new, and try again.`)
}
