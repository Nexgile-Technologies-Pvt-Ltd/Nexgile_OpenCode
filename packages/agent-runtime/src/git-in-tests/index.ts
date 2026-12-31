/** A Git server that is only in the memory, for the tests of packages (TOL-5, docs/agents/repositories.md). */
export { answersAs, gitlabAt } from './faces.ts'
export { createGitHost, type MadeUpGitHost, type MadeUpPull, type MadeUpRepository, type RepositoryOnHost, SITE_IN_TESTS } from './host.ts'
export { RepositoryInMemory } from './repository.ts'
