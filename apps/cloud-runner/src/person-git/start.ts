/** PRQ-6, wired up for the runner (`index.ts`): the sessions' own way to the Git servers over what `startGitHubAccess` made. */
import { chatHooks, setPersonInHooks } from '@nexgile/server-core/threads/worktrees'
import type { RunnerConfig } from '../config.ts'
import { haveFeaturesBeenHeard, isFeatureEnabled, onEnabledFeaturesChanged } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import type { GitHubAccessHandle } from '../github/access.ts'
import { credentialHelperValue } from '../github/gitconfig.ts'
import type { PlatformApi } from '../platform-api.ts'
import { sessionGitDirOf } from '../sandbox-launcher.ts'
import { neverApproves } from '../agent-approvals.ts'
import { ANSWER_MS, createPersonGitConnection } from './connection.ts'
import { createPersonGit, LOOK_MS, type PersonGitOptions, type PersonGitSessions } from './index.ts'

export const PERSON_COMMITS_FEATURE = 'cloud.person_commits'

export interface PersonGitParts {
  cfg: RunnerConfig
  github: GitHubAccessHandle
  api: (timeoutMs: number, retries: number) => PlatformApi
  token: () => string
  emit: (events: RunnerEventEntry[]) => void
  mergeRefusal: NonNullable<PersonGitOptions['mergeRefusal']>
}

export async function startPersonGit({ cfg, github, api, token, emit, mergeRefusal }: PersonGitParts): Promise<PersonGitSessions & { root: string }> {
  const root = sessionGitDirOf(github.socket.path)
  setPersonInHooks(true)
  let hooks: string | undefined
  const sessions = createPersonGit({
    connection: createPersonGitConnection({ api: api(4_000, 1), pullApi: api(60_000, 0), token, answerMs: ANSWER_MS * cfg.timeScale, configDir: cfg.configDir }),
    // Until the platform said what is on, it is asked: a commit in the wrong name stays wrong
    isOn: () => isFeatureEnabled(PERSON_COMMITS_FEATURE) || !haveFeaturesBeenHeard(),
    onFirst: () => github.renewSocket(),
    root,
    homeDir: cfg.homeDir,
    helper: credentialHelperValue(cfg.gitHelpersDir),
    host: cfg.github,
    allowHttp: cfg.environment === 'development' || cfg.environment === 'test',
    hostTokens: github.hostTokens,
    brokers: { full: github.broker, ...github.smallerBrokers },
    hooksDir: () => (hooks ??= chatHooks()),
    configDir: cfg.configDir,
    emit,
    mergeRefusal,
    neverApproves,
    lookMs: Math.max(1_000, LOOK_MS * cfg.timeScale),
  })
  github.setOpenAsPerson((by, remote, pull) => sessions.openPull(by, remote, pull))
  onEnabledFeaturesChanged(() => void sessions.follow())
  await sessions.follow()
  return { ...sessions, root }
}
