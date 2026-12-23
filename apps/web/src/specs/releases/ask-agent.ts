/**
 * RPO-10: the ways from the Releases pages into a chat with the agent. Each opens the agent drawer on a new chat with the
 * request filled in; nothing is sent, so the person writes or changes the question first.
 *
 * - **Ask about this release**: a question that names the release, which the agent answers from the code of that release
 *   (its tool `open_code_release`). For a release that names code (a branch, tag or commit).
 * - **Compare the code**: the project's copy of the built-in skill **Compare releases** with the two releases in the
 *   request. For two releases that name code in the same repository, or one and the project now (its default branch).
 *   What it finds is a note in the project's knowledge, so it needs the agent's writes and skills.
 */
import i18n from 'i18next'
import type { FlagKey, Release } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { namesCode } from './with-code'

/** The skill's catalogue source (`@nexgile/spec-model/skills`, whose catalogue stays out of the web app). */
export const COMPARE_RELEASES_SOURCE = 'builtin/compare-releases'

export const ASK_RELEASE_FLAGS = ['specs.agent_chat', 'specs.code_releases'] as const satisfies readonly FlagKey[]
export const COMPARE_RELEASES_FLAGS = [...ASK_RELEASE_FLAGS, 'specs.agent_writes', 'specs.agent_chat_skills'] as const satisfies readonly FlagKey[]

type IsOn = (orgId: string, key: FlagKey) => boolean
const isOnNow: IsOn = (orgId, key) => flagsStore.isOn(orgId, key)

export const askReleaseShown = (orgId: string, release: Pick<Release, 'repositories'>, isOn: IsOn = isOnNow): boolean => namesCode(release) && ASK_RELEASE_FLAGS.every((key) => isOn(orgId, key))

/** `to` null is the project now: its default branches, which every repository has. */
export function compareCodeShown(orgId: string, from: Pick<Release, 'repositories'>, to: Pick<Release, 'repositories'> | null, isOn: IsOn = isOnNow): boolean {
  if (!COMPARE_RELEASES_FLAGS.every((key) => isOn(orgId, key))) return false
  return to === null ? namesCode(from) : from.repositories.some((r) => r.repositoryId !== null && to.repositories.some((other) => other.repositoryId === r.repositoryId))
}

/** A release's name is a person's text: in a request it is on one line. */
const nameIn = (release: Pick<Release, 'name'>) => release.name.replace(/\s+/g, ' ').trim()
const pressed = () => (typeof document === 'undefined' ? null : document.activeElement)

export function askAboutRelease(orgId: string, projectId: string, release: Pick<Release, 'name'>): void {
  void openChatWithSkill({ orgId, projectId, request: i18n.t('specs.releases.code.askRequest', { release: nameIn(release) }), source: null, from: pressed() })
}

export function compareCode(orgId: string, projectId: string, from: Pick<Release, 'name'>, to: Pick<Release, 'name'> | null): void {
  const request = to === null ? i18n.t('specs.releases.code.compareNowRequest', { from: nameIn(from) }) : i18n.t('specs.releases.code.compareRequest', { from: nameIn(from), to: nameIn(to) })
  void openChatWithSkill({ orgId, projectId, request, source: COMPARE_RELEASES_SOURCE, from: pressed() })
}
