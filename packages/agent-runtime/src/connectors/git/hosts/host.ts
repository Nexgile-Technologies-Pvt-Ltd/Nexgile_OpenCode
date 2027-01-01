/** What every Git server is asked beside the repository itself. Each has its own words for it, and one file here. */
import { endOf } from '@nexgile/agent-spec/cut'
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
  /** All of them, of the newest try, for this commit: whoever has read only some of them cannot say that they are green. */
  checks(api: Api, repository: string, asked: { commit: string; number: string | null; branch: string | null }): Promise<CheckOfServer[]>
  /** The newest of them, the oldest of these first, without what the server itself has written. */
  comments(api: Api, repository: string, number: string, most: number): Promise<NewestComments>
  /** `to`: the comment that it answers. */
  answer(api: Api, repository: string, number: string, asked: { text: string; to: string | null }): Promise<{ id: string; address: string }>
  /** Null: this server has none. */
  issue: ((api: Api, repository: string, number: string) => Promise<IssueOfServer>) | null
  /** Whether a commit is a part of a branch. */
  has(api: Api, repository: string, branch: string, commit: string): Promise<boolean>
}

export interface NewestComments {
  comments: CommentOfServer[]
  /** There are more before these. */
  hasOlder: boolean
}
/** `isAll`: of each list of the server everything was read. Otherwise older ones are left out already. */
export function newestOf(read: readonly CommentOfServer[], most: number, isAll: boolean): NewestComments {
  const all = read.toSorted((a, b) => a.at.localeCompare(b.at))
  return { comments: all.slice(-most), hasOlder: !isAll || all.length > most }
}

const MOST_WORDS = 4_000
/** Colors and other signs for a terminal, and the time before each line. */
const SIGNS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]|\\r`, 'g')
const TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/gm
/** The end of a log says why it is red. Its beginning says how the machine was set up. */
export function endOfLog(log: string | null, most = MOST_WORDS): string {
  const plain = (log ?? '').replace(SIGNS, '').replace(TIME, '').trimEnd()
  if (plain.length <= most) return plain
  const end = endOf(plain, most)
  return `…${end.slice(end.indexOf('\n') + 1)}`
}
/** Only of so many red checks somebody reads why. Of the others the agent hears that nobody has. */
export const MOST_READ = 5
export const NOT_READ = `Why it is red was read only for the first ${MOST_READ} red ones. Look at its address.`
