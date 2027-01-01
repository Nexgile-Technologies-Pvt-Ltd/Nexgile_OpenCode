/** PRQ-6 and PRQ-7, wired up for the runner (`index.ts`): the sessions' own way to the Git servers over what `startGitHubAccess` made, and what signs their commits. */
import { join } from 'node:path'
import { chatHooks, setOwnGitEnv, setPersonInHooks } from '@nexgile/server-core/threads/worktrees'
import type { RunnerConfig } from '../config.ts'
import { haveFeaturesBeenHeard, isFeatureEnabled, onEnabledFeaturesChanged } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import type { GitHubAccessHandle } from '../github/access.ts'
import { credentialHelperValue } from '../github/gitconfig.ts'
import type { PlatformApi } from '../platform-api.ts'
import { sessionGitDirOf } from '../sandbox-launcher.ts'
import { neverApproves } from '../agent-approvals.ts'
import { ANSWER_MS } from './answers.ts'
import { createPersonGitConnection } from './connection.ts'
import { createSigningConnection } from './signing.ts'
import { createPersonGit, LOOK_MS, type PersonGitOptions, type PersonGitSessions } from './index.ts'

export const PERSON_COMMITS_FEATURE = 'cloud.person_commits'
export const REPOSITORY_RIGHTS_FEATURE = 'cloud.repository_rights'
export const SIGNED_COMMITS_FEATURE = 'cloud.signed_commits'

export interface PersonGitParts {
  cfg: RunnerConfig
  github: GitHubAccessHandle
  api: (timeoutMs: number, retries: number) => PlatformApi
  token: () => string
  emit: (events: RunnerEventEntry[]) => void
  mergeRefusal: NonNullable<PersonGitOptions['mergeRefusal']>
  writersFor: PersonGitOptions['writersFor']
}

export async function startPersonGit({ cfg, github, api, token, emit, mergeRefusal, writersFor }: PersonGitParts): Promise<PersonGitSessions & { root: string }> {
  const root = sessionGitDirOf(github.socket.path)
  setPersonInHooks(true)
  let hooks: string | undefined
  // Until the platform said what is on, it is asked: a commit in the wrong name, or without its signature, stays so
  const isOn = (feature: Parameters<typeof isFeatureEnabled>[0]): boolean => isFeatureEnabled(feature) || !haveFeaturesBeenHeard()
  const answerMs = ANSWER_MS * cfg.timeScale
  const sessions = createPersonGit({
    connection: createPersonGitConnection({ api: api(4_000, 1), pullApi: api(60_000, 0), token, answerMs, configDir: cfg.configDir }),
    // with either of them the platform says what holds
    isOn: () => isOn(PERSON_COMMITS_FEATURE) || isOn(REPOSITORY_RIGHTS_FEATURE),
    signing: {
      connection: createSigningConnection({ api: api(4_000, 1), signApi: api(10_000, 0), token, answerMs, configDir: cfg.configDir }),
      isOn: () => isOn(SIGNED_COMMITS_FEATURE),
      program: join(cfg.gitHelpersDir, 'git-sign-nexgile'),
    },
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
    writersFor,
    neverApproves,
    lookMs: Math.max(1_000, LOOK_MS * cfg.timeScale),
  })
  setOwnGitEnv((env) => sessions.ownEnv(env))
  github.setOpenAsPerson((by, remote, pull) => sessions.openPull(by, remote, pull), (people, remote) => sessions.mayWrite(people, remote))
  onEnabledFeaturesChanged(() => void sessions.follow())
  await sessions.follow()
  return { ...sessions, root }
}
