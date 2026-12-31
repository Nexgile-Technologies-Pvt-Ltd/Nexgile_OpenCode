/** AUT-3 (#2350): which message of a Git host is a sign to look, at what, and what of it goes along: nothing but a commit and a number. */
import { describe, expect, test } from 'bun:test'
import { AZURE_EVENTS } from '../../../modules/git/azure-devops/events.ts'
import { BITBUCKET_CLOUD_EVENTS, BITBUCKET_PUSH_EVENTS, BITBUCKET_SERVER_EVENTS } from '../../../modules/git/bitbucket/events.ts'
import { signOf } from '../signals.ts'

type Told = Parameters<typeof signOf>[0]
const sign = (provider: Told['provider'], event: string, payload: object = {}, action: string | null = null) => signOf({ provider, event, action, payload } as Told)
const none = { commits: [], numbers: [] }
const sha = 'c'.repeat(40)

describe('a message of', () => {
  test('GitHub', () => {
    const of = (event: string, payload?: object, action?: string | null) => sign('github', event, payload, action)
    for (const [event, part] of [['pull_request', 'pulls'], ['pull_request_review', 'pulls'], ['pull_request_review_comment', 'comments'], ['issue_comment', 'comments'], ['release', 'releases'], ['deployment_status', 'deployments'], ['issues', 'issues']]) {
      expect([event, of(event!, { action: 'opened', text: 'never read' }, 'opened')]).toEqual([event, { parts: [part], hints: none } as never])
    }
    // checks are news when they end; what other programs check stands in no list of GitHub's, so their commit goes along
    expect([of('workflow_run', {}, 'in_progress'), of('check_run', {}, 'created'), of('status', { state: 'pending', sha })]).toEqual([null, null, null])
    expect(of('workflow_run', { workflow_run: { head_sha: sha } }, 'completed')).toEqual({ parts: ['checks'], hints: none })
    expect(of('check_run', { check_run: { head_sha: sha } }, 'completed')).toEqual({ parts: ['checks'], hints: { commits: [sha], numbers: [] } })
    expect(of('check_suite', { check_suite: { head_sha: sha } }, 'completed')!.hints.commits).toEqual([sha])
    expect(of('status', { state: 'failure', sha })!.hints.commits).toEqual([sha])
    for (const event of ['push', 'installation', 'star', 'constructor', '__proto__']) expect([event, of(event)]).toEqual([event, null])
  })
  test('GitLab', () => {
    const of = (event: string, payload?: object) => sign('gitlab', event, payload)
    for (const [event, part] of [['Merge Request Hook', 'pulls'], ['Note Hook', 'comments'], ['Release Hook', 'releases'], ['Issue Hook', 'issues'], ['Work Item Hook', 'issues']]) expect([event, of(event!)]).toEqual([event, { parts: [part], hints: none } as never])
    expect(['success', 'failed', 'canceled', 'running', 'pending', 'skipped'].map((status) => of('Pipeline Hook', { object_attributes: { status } })?.parts)).toEqual([['checks'], ['checks'], ['checks'], undefined, undefined, undefined])
    expect(['success', 'running'].map((status) => of('Deployment Hook', { status })?.parts)).toEqual([['deployments'], undefined])
    for (const event of ['Push Hook', 'Tag Push Hook', 'Job Hook', 'Confidential Issue Hook', 'Confidential Note Hook']) expect([event, of(event)]).toEqual([event, null])
  })
  test('Azure DevOps and Bitbucket: every event that the platform asks them for leads to a look, but a push', () => {
    const pullRequest = { number: 12 }
    expect(AZURE_EVENTS.map((event) => [event, sign('azure_devops', event, { pullRequest })])).toEqual([
      ['git.push', null], ['git.pullrequest.created', { parts: ['pulls'], hints: { commits: [], numbers: [12] } }], ['git.pullrequest.updated', { parts: ['pulls'], hints: { commits: [], numbers: [12] } }],
      ['ms.vss-code.git-pullrequest-comment-event', { parts: ['comments'], hints: { commits: [], numbers: [12] } }],
    ])
    for (const event of [...BITBUCKET_CLOUD_EVENTS, ...BITBUCKET_SERVER_EVENTS]) {
      const part = event.includes('commit_status') ? 'checks' : event.includes('comment') ? 'comments' : 'pulls'
      expect([event, sign('bitbucket', event)?.parts]).toEqual([event, (BITBUCKET_PUSH_EVENTS as readonly string[]).includes(event) ? undefined : [part]] as never)
    }
    expect(sign('bitbucket', 'repo:commit_status_updated', { commit: sha })!.hints).toEqual({ commits: [sha], numbers: [] })
    // an event of one host says nothing at another
    expect([sign('gitlab', 'pull_request'), sign('github', 'Merge Request Hook'), sign('bitbucket', 'git.pullrequest.created')]).toEqual([null, null, null])
  })
  test('nobody we know: whatever its content is, nothing breaks', () => {
    for (const payload of [null, 7, 'text', [], { object_attributes: 'x' }, { pullRequest: { number: -1 }, commit: 5 }, { check_run: [] }, { sha: {} }]) {
      for (const [provider, event] of [['github', 'check_run'], ['github', 'status'], ['gitlab', 'Pipeline Hook'], ['azure_devops', 'git.pullrequest.created'], ['bitbucket', 'pr:opened']] as const) {
        const { hints } = sign(provider, event, payload as never, 'completed') ?? { hints: none }
        expect([event, hints]).toEqual([event, none])
      }
    }
  })
})
