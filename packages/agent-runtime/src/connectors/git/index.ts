/** A Git server as a connection (TOL-5, docs/agents/repositories.md). */
export { type Changes, createGitConnector, type GitConnectorOptions, type GivenInTests, mayWorkIn, type PreparedChange } from './connector.ts'
export { CHECK_STATES, type CheckOfServer, type CommentOfServer, HOSTS, type PullRequest } from './hosts/index.ts'
export { Repository } from './repository.ts'
export { type Refusal, type SeenChange, whyNotBranch, whyNotChange, whyNotRepository } from './rules.ts'
export { type BranchesOfServer, createGitRepositories, type GitPlace, type GitRepositories, type GitRules, type NotGivenByServer, type PullRequestNow } from './sources.ts'
export { GIT_SERVERS, type GitServer, type GitSettings, GitSettingsSchema, gitSettingsProblem, type GitWay, gitWayOf, GitWaySchema, NAME_OF_SERVER, siteOf, USUAL_AUTHOR_EMAIL, USUAL_BRANCHES, USUALLY_NEVER, USUALLY_NOT_IN_CODE } from './settings.ts'
