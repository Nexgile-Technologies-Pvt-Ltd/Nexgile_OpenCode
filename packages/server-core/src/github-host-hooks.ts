/**
 * The setters a host uses to give the engine its own GitHub access (RUN-03, the cloud runner): an
 * installation token for the PR watcher, the connected repositories for Coding mode's picker (and the
 * clone refusal of any other; RUN-19: GitLab projects too, keyed by `listedRepoKey`), the API base for GraphQL, and
 * the App's bot login for threads.
 * RUN-19: its own Git host for threads (GitLab's merge requests next to GitHub's pull requests), with what it is built
 * from (`ThreadGitHub`, its errors and its command runner), and the chat chip's GitLab hosts and merge request reader.
 * RPO-11: what fills in the submodules of a new worktree.
 * The desktop calls none of them: it keeps using the person's `gh` login.
 */
export { setPlatformGitHubToken, type PlatformGitHubTokenSource } from './services/pr-watch/token-chain'
export { listedRepoKey, setGitHubRepoLister, type GitHubRepoLister } from './services/coding-repos/github'
export { NOT_CONNECTED_MESSAGE } from './services/coding-repos/worktree'
export { setWorktreeSubmodules, type WorktreeSubmodules } from './services/coding-repos/worktree-submodules'
export { setGitHubApiBase, graphqlEndpoint, type GitHubApiBase } from './services/pr-watch/remote-url'
export { setGitHubViewerLogin } from './threads/github'
export { setThreadGitHost, type CodeToCheck, type ThreadGitHost } from './threads/git-host'
export { keepCodeCheck } from './threads/code-check'
export { ThreadGitHub, GitHubCliError, runCommand, type CommandRunner, type PrAddress, type PrToCreate, type PullRequestBy } from './threads/github'
export { writeAnswers, type AnswerWritten, type RequestAnswer } from './threads/request-reviews'
export { TemplateProblem, repositoryTemplate, type TemplateFor } from './threads/pr-template'
export { setExtraRemoteHosts, type ExtraRemoteHost, type RepoCoordinates } from './services/pr-watch/remote-url'
export { setMergeRequestWatchClient, type MergeRequestWatchClient, type WatchedPr } from './services/pr-watch/registry'
