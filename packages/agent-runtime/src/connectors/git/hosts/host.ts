/** What every Git server is asked beside the repository itself. Each has its own words for it, and one file here. */
import type { CheckOfServer, CommentOfServer, PullRequest } from '../../../contracts/index.ts'
import type { Api } from './api.ts'

export interface IssueOfServer {
  number: string
  title: string
  text: string
  state: string
  address: string
}

export interface OpenAsked {
  branch: string
  into: string
  title: string
  text: string
}

export interface Host {
  /** Headers of each question. */
  headers?: Readonly<Record<string, string>>
  /** The longest text that a pull request takes. */
  longestText: number
  /** The path of a repository behind the address of the server, for Git itself. */
  pathOf(repository: string): string
  /** Newest first. */
  pullRequests(api: Api, repository: string, asked: { branch?: string; state: 'open' | 'all'; most: number }): Promise<PullRequest[]>
  pullRequest(api: Api, repository: string, number: string): Promise<PullRequest>
  open(api: Api, repository: string, asked: OpenAsked): Promise<PullRequest>
  /** Those of the newest try, for this commit. */
  checks(api: Api, repository: string, asked: { commit: string; number: string | null; branch: string | null }): Promise<CheckOfServer[]>
  /** Oldest first, without what the server itself has written. */
  comments(api: Api, repository: string, number: string, most: number): Promise<CommentOfServer[]>
  /** `to`: the comment that it answers. */
  answer(api: Api, repository: string, number: string, asked: { text: string; to: string | null }): Promise<{ id: string; address: string }>
  /** Null: this server has none. */
  issue: ((api: Api, repository: string, number: string) => Promise<IssueOfServer>) | null
  /** Whether a commit is a part of a branch. */
  has(api: Api, repository: string, branch: string, commit: string): Promise<boolean>
}

const MOST_WORDS = 4_000
/** Colors and other signs for a terminal, and the time before each line. */
const SIGNS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]|\\r`, 'g')
const TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/gm
/** The end of a log says why it is red. Its beginning says how the machine was set up. */
export function endOfLog(log: string | null, most = MOST_WORDS): string {
  const plain = (log ?? '').replace(SIGNS, '').replace(TIME, '').trimEnd()
  if (plain.length <= most) return plain
  const end = plain.slice(-most)
  return `…${end.slice(end.indexOf('\n') + 1)}`
}
/** Only of so many red checks somebody reads why. */
export const MOST_READ = 5
