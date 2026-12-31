/** A Git server as a connection (TOL-5, docs/agents/repositories.md). */
export { createGitConnector, type GitConnectorOptions, type GivenInTests, mayWorkIn } from './connector.ts'
export { HOSTS } from './hosts/index.ts'
export { Repository } from './repository.ts'
export { whyNotBranch, whyNotChange, whyNotRepository } from './rules.ts'
export { createGitRepositories } from './sources.ts'
export { GIT_SERVERS, type GitServer, type GitSettings, GitSettingsSchema, gitSettingsProblem, type GitWay, gitWayOf, GitWaySchema, NAME_OF_SERVER, siteOf, USUAL_AUTHOR_EMAIL, USUAL_BRANCHES, USUALLY_NEVER, USUALLY_NOT_IN_CODE } from './settings.ts'
