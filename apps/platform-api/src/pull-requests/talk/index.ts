/** Who speaks at which Git host about a pull request (PRQ-5): the connection of the organisation reads, a person or the connection writes. */
import type { AppDeps } from '../../http/deps.ts'
import { bitbucketServerSlug } from '../../modules/git/person/bitbucket.ts'
import { rulesOf } from '../../modules/git/connections.ts'
import { productOf, wordsOfHost } from '../../review/hosts/words.ts'
import { azureHost, bitbucketHost, gitlabHost } from '../../specs/repo-sync/hosts.ts'
import type { RequestsPlace } from '../hosts/index.ts'
import { azureTalk, azureVoice } from './azure-devops.ts'
import { bitbucketCloudTalk, bitbucketCloudVoice } from './bitbucket-cloud.ts'
import { bitbucketServerTalk, bitbucketServerVoice } from './bitbucket-server.ts'
import { gitHubTalk, gitHubVoice, solvedAtGitHub } from './github.ts'
import { gitLabTalk, gitLabVoice } from './gitlab.ts'
import type { HostTalk, HostVoice } from './host.ts'
import { asAzure, asBitbucket, asGitLab, gitHubSay, sayAsPerson } from './say.ts'

export interface TalkPlace extends RequestsPlace {
  htmlUrl: string
  /** Where its host is, as `person_git_accounts` has it. */
  baseUrl: string
  /** Only a customer's relay reaches the host (RPO-9). */
  isRelayed: boolean
}

/** Somebody's account at the host, with the access that they allowed. */
export interface AtHost {
  id: string
  login: string
  token: string
}

export interface TalkHosts {
  talk(orgId: string, place: TalkPlace): HostTalk
  /** `who` null: as the connection, which writes comments and nothing else. */
  voice(orgId: string, place: TalkPlace, who: AtHost | null, signal: AbortSignal): HostVoice
}

/** What the host would take as an order in a comment is none any more, whoever wrote it (`/merge` at GitLab). */
export const safeWords = (place: Pick<TalkPlace, 'provider' | 'htmlUrl'>, body: string): string => wordsOfHost(productOf(place)).safe(body)
const safely = (voice: HostVoice, place: TalkPlace): HostVoice => ({
  send: (review, notes) => voice.send({ ...review, body: safeWords(place, review.body), comments: review.comments.map((c) => ({ ...c, body: safeWords(place, c.body) })) }, notes),
  merge: voice.merge,
})

export function talkHosts(deps: Pick<AppDeps, 'db' | 'git' | 'gitTokens'>): TalkHosts {
  const hosts = { gitlab: gitlabHost(deps), azure_devops: azureHost(deps), bitbucket: bitbucketHost(deps) }
  const rules = rulesOf(deps.gitTokens)
  const at = ({ id, installationId }: TalkPlace) => ({ installationId, gitRepositoryId: id })
  const gitHubToken = (orgId: string, place: TalkPlace, permissionSet: 'spec_pr_sync' | 'review' | 'review_resolve') => async () =>
    (await deps.git.requireApp().tokens.installationToken({ orgId, installationId: place.installationId, repositoryIds: [place.id], permissionSet, purpose: 'platform' })).token
  const gitHubApp = (orgId: string, place: TalkPlace, set: Parameters<typeof gitHubToken>[2]) =>
    gitHubSay(deps.git.client, place.fullName, gitHubToken(orgId, place, set), () => deps.git.requireApp().tokens.forgetInstallation(place.installationId))
  return {
    talk(orgId, place) {
      if (place.provider === 'github') {
        // only whoever may write sees how a repository lets people merge
        return gitHubTalk({ repository: place.fullName, says: gitHubApp(orgId, place, 'spec_pr_sync'), settings: gitHubApp(orgId, place, 'review_resolve'), solved: (number) => solvedAtGitHub(deps.git.client, place.fullName, gitHubToken(orgId, place, 'spec_pr_sync'), number) })
      }
      if (place.provider === 'gitlab') return gitLabTalk(hosts.gitlab(orgId, at(place)))
      if (place.provider === 'azure_devops') return azureTalk(hosts.azure_devops(orgId, at(place)))
      return (productOf(place) === 'bitbucket_cloud' ? bitbucketCloudTalk : bitbucketServerTalk)(hosts.bitbucket(orgId, at(place)))
    },
    voice(orgId, place, who, signal) {
      const asPerson = who === null ? null : sayAsPerson(deps.git.client, rules, { repository: place, token: who.token, signal })
      const voice = (): HostVoice => {
        if (place.provider === 'github') return gitHubVoice(asPerson ?? gitHubApp(orgId, place, 'review'), place.fullName)
        if (place.provider === 'gitlab') {
          const reads = hosts.gitlab(orgId, at(place))
          return gitLabVoice(reads, asPerson ?? asGitLab(reads), who?.login ?? null)
        }
        if (place.provider === 'azure_devops') {
          const reads = hosts.azure_devops(orgId, at(place))
          return azureVoice(reads, asPerson ?? asAzure(reads), who?.id ?? null)
        }
        const reads = hosts.bitbucket(orgId, at(place))
        const say = asPerson ?? asBitbucket(reads)
        if (productOf(place) === 'bitbucket_cloud') return bitbucketCloudVoice(reads, say)
        return bitbucketServerVoice(reads, say, { slug: who === null ? null : () => bitbucketServerSlug(rules, place.baseUrl, who.token, who.login), isRelayed: place.isRelayed })
      }
      return safely(voice(), place)
    },
  }
}
