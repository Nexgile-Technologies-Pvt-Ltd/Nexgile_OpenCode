/** What the library of skills works with, made from what the service has: its routes and the daily look at where skills came from (BLD-7). */
import type { AppDeps } from '../../http/deps.ts'
import { developmentRules, FAKE_OPEN_GIT_HOSTS } from '../../knowledge/connections/development.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import { assertHostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import { studioEnv } from '../env.ts'
import type { OpenRules } from './from/open-place.ts'
import type { SkillsEnv } from './service.ts'

let testRules: OpenRules | null = null
/** For tests: a network in memory. NODE_ENV=test only. */
export function setOpenGitRulesForTests(own: OpenRules | null): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('setOpenGitRulesForTests is only for NODE_ENV=test')
  testRules = own
}

export function skillsEnv(deps: AppDeps): SkillsEnv {
  const fake = deps.config.gitHosts.openGitFakeUrl
  // never an address of the own network, also where a connected Git server may stand there
  const rules: OpenRules = fake ? developmentRules([{ url: fake, hosts: FAKE_OPEN_GIT_HOSTS }]) : {}
  return {
    ...studioEnv(deps),
    notifier: deps.notifier,
    db: deps.db,
    host: repoSyncHost(deps, 'repository_read'),
    assertHost(who, provider) {
      if (provider === 'github' && !deps.git.app) throw githubNotConfigured()
      if (provider === 'gitlab' || provider === 'azure_devops' || provider === 'bitbucket') assertHostOn(deps, who, provider)
    },
    open: () => testRules ?? rules,
  }
}
