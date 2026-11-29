/**
 * The setters a host uses to give the engine its own GitHub access (RUN-03, the cloud runner): an
 * installation token for the PR watcher, the connected repositories for Coding mode's picker (and the
 * clone refusal of any other), the API base for GraphQL, and the App's bot login for threads.
 * The desktop calls none of them: it keeps using the person's `gh` login.
 */
export { setPlatformGitHubToken, type PlatformGitHubTokenSource } from './services/pr-watch/token-chain'
export { setGitHubRepoLister, type GitHubRepoLister } from './services/coding-repos/github'
export { NOT_CONNECTED_MESSAGE } from './services/coding-repos/worktree'
export { setGitHubApiBase, graphqlEndpoint, type GitHubApiBase } from './services/pr-watch/remote-url'
export { setGitHubViewerLogin } from './threads/github'
