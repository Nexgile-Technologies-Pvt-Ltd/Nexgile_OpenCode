/**
 * How each code host reads what the automatic review writes there, and what its people can do with it (PRQ-3). The texts (texts.ts) take their
 * words from here, so that a comment promises nothing that its host does not have. The guide says the same in one table
 * (docs/cloud/automatic-review.md, "What each code host can do").
 *
 * - **GitHub** and **GitLab** show `<details>` and `<sub>`, and hide `<!-- -->`.
 * - **Azure DevOps** hides `<!-- -->`; its guide names `<details>` for a wiki only (https://learn.microsoft.com/en-us/azure/devops/project/wiki/markdown-guidance).
 * - **Bitbucket** shows HTML as text in both products. A reference that nothing uses is not shown there, so that is the hidden line.
 */
export type ReviewProduct = 'github' | 'gitlab' | 'azure_devops' | 'bitbucket_cloud' | 'bitbucket_server'

export interface HostWords {
  /** As people call it. */
  name: string
  request: 'pull request' | 'merge request'
  /** A line that nobody sees on the page. */
  hidden(mark: string): string
  /** Whether a part of a comment can be folded, and written small. */
  hasHtml: boolean
  /** Whether a comment can stand at several lines at once. */
  hasRanges: boolean
  /** What stands behind the fence of a change that a person takes over with one press; null: the host has none for such lines, or for such a text. */
  suggestion(change: { line: number; startLine: number | null; text: string }): string | null
  /** How somebody asks for the same review once more: "The review starts again when …". */
  again: string
  /** The longest summary: a good part under what a comment may have. */
  maxChars: number
  /** The last look at a comment before it goes out. */
  safe(body: string): string
}

const comment = (mark: string): string => `<!-- ${mark} -->`
const reference = (mark: string): string => `[//]: # (${mark})`
const same = (body: string): string => body
const PRESS_AGAIN = 'somebody presses Review again in Nexgile'
/** Bitbucket Data Center takes 32,768 characters in a comment. */
const BITBUCKET_MAX = 30_000
const NO_WIDTH = '\u200b'

const COMMAND = /^[^\S\n]*\/[a-z]/im
/** What GitLab leaves alone when it looks for commands in a comment. A longer fence ends for it at the first three backticks on a line. */
const GITLAB_CODE = /^```[^\n]*\n(?:[\s\S]*?\n)??```[^\S\n]*$/gm

/**
 * GitLab does what a line of a comment says that begins with `/merge`, `/approve` or `/close`, with the rights of the token that wrote it
 * (https://docs.gitlab.com/user/project/quick_actions/). Nothing that an agent wrote, or that stands in the code it read, may do that.
 */
export function withoutQuickActions(body: string): string {
  const quiet = (text: string): string => text.replace(/^([^\S\n]*\/)(?=[a-z])/gim, `$1${NO_WIDTH}`)
  let out = ''
  let at = 0
  for (const code of body.matchAll(GITLAB_CODE)) {
    out += quiet(body.slice(at, code.index)) + code[0]
    at = code.index + code[0].length
  }
  return out + quiet(body.slice(at))
}

const HOSTS: Readonly<Record<ReviewProduct, HostWords>> = {
  github: { name: 'GitHub', request: 'pull request', hidden: comment, hasHtml: true, hasRanges: true, suggestion: () => 'suggestion', again: 'somebody runs this check again', maxChars: 60_000, safe: same },
  gitlab: {
    name: 'GitLab', request: 'merge request', hidden: comment, hasHtml: true, hasRanges: true, again: PRESS_AGAIN, maxChars: 60_000, safe: withoutQuickActions,
    // it counts from the line of the comment, and takes at most 100 lines above it (https://docs.gitlab.com/user/project/merge_requests/reviews/suggestions/)
    suggestion: ({ line, startLine, text }) => (line - (startLine ?? line) > 100 || (/^\s*```/m.test(text) && COMMAND.test(text)) ? null : `suggestion:-${line - (startLine ?? line)}+0`),
  },
  // "for a specific line or multiple lines" (https://learn.microsoft.com/en-us/azure/devops/project/wiki/markdown-guidance#suggest-change)
  azure_devops: { name: 'Azure DevOps', request: 'pull request', hidden: comment, hasHtml: false, hasRanges: true, suggestion: () => 'suggestion', again: PRESS_AGAIN, maxChars: 60_000, safe: same },
  // "a single line of code" (https://www.atlassian.com/blog/bitbucket/code-suggestions)
  bitbucket_cloud: { name: 'Bitbucket', request: 'pull request', hidden: reference, hasHtml: false, hasRanges: true, suggestion: ({ startLine }) => (startLine === null ? 'suggestion' : null), again: PRESS_AGAIN, maxChars: BITBUCKET_MAX, safe: same },
  // the same (https://confluence.atlassian.com/bitbucketserver094/commenting-on-a-pull-request-1489802079.html)
  bitbucket_server: { name: 'Bitbucket', request: 'pull request', hidden: reference, hasHtml: false, hasRanges: false, suggestion: ({ startLine }) => (startLine === null ? 'suggestion' : null), again: PRESS_AGAIN, maxChars: BITBUCKET_MAX, safe: same },
}

export const wordsOfHost = (product: ReviewProduct): HostWords => HOSTS[product]
export const GITHUB_WORDS = HOSTS.github

/** Which product a repository lives on: Bitbucket's two are told apart by its address. */
export function productOf(repository: { provider: string; htmlUrl: string | null }): ReviewProduct {
  if (repository.provider === 'gitlab' || repository.provider === 'azure_devops') return repository.provider
  if (repository.provider !== 'bitbucket') return 'github'
  return /^https:\/\/bitbucket\.org(?:\/|$)/i.test(repository.htmlUrl ?? '') ? 'bitbucket_cloud' : 'bitbucket_server'
}
