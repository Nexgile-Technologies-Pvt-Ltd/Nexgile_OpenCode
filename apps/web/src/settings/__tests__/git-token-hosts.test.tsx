/**
 * PLT-06: GitLab and other Git servers on the Git settings page. The forms find what is wrong before they send, and read an
 * address as the server does. Each reason of `GIT_HOST_PROBLEMS` has words under the field it is about, and of several
 * repositories the refused one is named. The dialog for GitLab's webhook and the guides have the names of the forms.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AddRepositoriesBody, CreateConnectionBody, GIT_HOST_PROBLEMS, PlatformApiError, RotateTokenBody, type GitConnection } from '@nexgile/platform-client'
import { createElement } from 'react'
import { GUIDE_FILES, guideProblems, readGuide } from '../../guides/guides'
import { en, render } from '../../specs/__tests__/fixtures'
import {
  addRepositoriesBody, cloneUrlsOf, GIT_SERVER_LABELS, gitLabAddress, gitLabConnectBody, gitLabForm, GITLAB_LABELS, gitLabProblemKey, gitLabProblems, gitLabRefusal, gitServerConnectBody, gitServerForm, gitServerProblemKey, gitServerProblems,
  gitServerRefusal, REPOSITORIES_MAX, repositoriesProblem, repositoriesRefusal, tokenBody, withoutToken, type GitServerForm,
} from '../pages/git-token-model'
import { isSigningToken } from '../pages/GitLabSigningToken'
import { HookValues, hooksHostOf, type HooksHost } from '../pages/HostHooksDialog'

const REPO = resolve(import.meta.dir, '../../../../..')
const TOKEN = 'made-up-token'
const refused = (details: unknown, code = 'validation_failed', status = 400) => new PlatformApiError({ status, code: code as never, message: 'refused (test)', requestId: 'req_1', details })
const server: GitServerForm = { repositories: 'https://git.example.com/team/app.git\n\n  https://git.example.com/team/lib.git ', username: 'nexgile', token: TOKEN }

describe('the address of a GitLab', () => {
  const GIVEN: Array<[string, string | null]> = [
    ['https://gitlab.com', 'https://gitlab.com'],
    [' gitlab.com/ ', 'https://gitlab.com'],
    ['https://www.gitlab.com', 'https://gitlab.com'],
    // gitlab.com has no path: what follows is a group or a project
    ['https://gitlab.com/acme/payments', 'https://gitlab.com'],
    ['https://git.example.com:8443', 'https://git.example.com:8443'],
    ['https://Git.Example.com/gitlab/', 'https://git.example.com/gitlab'],
    ['http://gitlab.com', null],
    ['https://ann:secret@git.example.com', null],
    ['https://git.example.com?x=1', null],
    ['git@gitlab.com:acme/app.git', null],
    ['acme/app', null],
    ['git lab', null],
  ]

  test('is read as the server reads it, and gitlab.com is there from the start', async () => {
    // by its path: the web app's type check does not include the server
    const { normaliseBaseUrl } = (await import(join(REPO, 'apps/platform-api/src/modules/git/url-normalise.ts') as string)) as { normaliseBaseUrl(text: string): { baseUrl: string } | { problem: string } }
    for (const [given, address] of GIVEN) {
      expect([given, gitLabAddress(given)]).toEqual([given, address])
      expect([given, gitLabProblems({ address: given, token: TOKEN }).address?.key]).toEqual([given, address ? undefined : 'web.settings.git.gitlab.problem.addressInvalid'])
      if (address) expect(normaliseBaseUrl(address)).toMatchObject({ baseUrl: address })
    }
    expect(gitLabForm()).toEqual({ address: 'https://gitlab.com', token: '' })
    expect(gitLabProblems({ address: ' ', token: '' })).toEqual({ address: { key: 'web.settings.connections.form.addressMissing' }, token: { key: 'web.settings.connections.form.tokenMissing' } })
  })

  test('goes out with the token, without spaces', () => {
    expect(CreateConnectionBody.parse(gitLabConnectBody({ address: 'https://gitlab.com/acme', token: ` ${TOKEN} ` }))).toEqual({ provider: 'gitlab', baseUrl: 'https://gitlab.com', label: 'gitlab.com', token: TOKEN })
    expect(RotateTokenBody.parse(tokenBody({ token: ` ${TOKEN} ` }))).toEqual({ token: TOKEN })
  })
})

describe('another Git server', () => {
  test('names the repository that cannot be right, or is on another server', () => {
    const problem = (repositories: string, host?: string) => repositoriesProblem(repositories, host)
    expect(problem(server.repositories)).toBeNull()
    expect(problem(' \n ')?.key).toBe('web.settings.git.server.repositoriesMissing')
    for (const url of ['git@git.example.com:team/app.git', 'http://git.example.com/team/app.git', 'https://git.example.com/', 'team/app'])
      expect(problem(`https://git.example.com/team/app.git\n${url}`)).toEqual({ key: 'web.settings.git.server.problem.repositoryInvalid', values: { url } })
    // the password in it is not shown again
    for (const signIn of ['ann', 'ann:a-made-up-word']) expect(problem(`https://${signIn}@git.example.com/team/app.git`)).toEqual({ key: 'web.settings.git.server.problem.repositoryHasSignIn' })
    // the form that adds more of them has no fields for a user name and a password
    expect(problem('https://ann:a-made-up-word@git.example.com/team/app.git', 'git.example.com')).toEqual({ key: 'web.settings.git.server.problem.repositoryHasSignInMore' })
    const other = 'https://elsewhere.example.com/team/app.git'
    expect(problem(`${server.repositories}\n${other}`)).toEqual({ key: 'web.settings.git.server.problem.otherServer', values: { url: other, host: 'git.example.com' } })
    expect(problem(other, 'git.example.com')?.key).toBe('web.settings.git.server.problem.otherServer')
    const many = (count: number) => Array.from({ length: count }, (_, i) => `https://git.example.com/team/app-${i}.git`).join('\n')
    expect(problem(many(REPOSITORIES_MAX))).toBeNull()
    expect(problem(many(REPOSITORIES_MAX + 1))).toEqual({ key: 'web.settings.git.server.repositoriesTooMany', values: { max: REPOSITORIES_MAX } })
  })

  test('takes the address of the server from the repositories, each of them once', () => {
    const twice = `${server.repositories}\nhttps://GIT.example.com/team/app.git`
    const cloneUrls = ['https://git.example.com/team/app.git', 'https://git.example.com/team/lib.git']
    expect(CreateConnectionBody.parse(gitServerConnectBody({ ...server, repositories: twice, username: ' nexgile ' }))).toEqual({ provider: 'generic', baseUrl: 'https://git.example.com', label: 'git.example.com', username: 'nexgile', token: TOKEN, cloneUrls })
    expect(AddRepositoriesBody.parse(addRepositoriesBody({ repositories: twice }))).toEqual({ cloneUrls })
    expect(cloneUrlsOf('git.example.com:8443/app.git')).toEqual(['https://git.example.com:8443/app.git'])
  })

  test('a new connection needs a user name; a new token keeps the one there is, unless another is given', () => {
    expect(Object.keys(gitServerProblems(gitServerForm(), true)).sort()).toEqual(['repositories', 'token', 'username'])
    expect(Object.keys(gitServerProblems(gitServerForm(), false))).toEqual(['token'])
    for (const username of ['a b', 'a:b', 'x'.repeat(101)]) expect(gitServerProblems({ ...server, username }, false).username?.key).toBe('web.settings.git.server.usernameInvalid')
    expect(RotateTokenBody.parse(tokenBody({ ...server, username: ' ' }))).toEqual({ token: TOKEN })
    expect(RotateTokenBody.parse(tokenBody(server))).toEqual({ token: TOKEN, username: 'nexgile' })
    expect(withoutToken(server)).toEqual({ ...server, token: '' })
  })
})

describe('a refusal', () => {
  const OF_ONE_ONLY = { gitlab: ['username_missing', 'repository_invalid', 'repository_unknown', 'not_git'], server: ['not_gitlab', 'scope_missing', 'personal_token', 'no_project', 'other_target'] }

  test('each reason of the server that a host can give has its own words', () => {
    for (const [keyOf, none] of [[gitLabProblemKey, OF_ONE_ONLY.gitlab], [gitServerProblemKey, OF_ONE_ONLY.server]] as const) {
      const own = GIT_HOST_PROBLEMS.filter(reason => !none.includes(reason))
      const texts = own.map(reason => en(keyOf(reason), { url: 'https://git.example.com/team/app.git' }))
      expect(new Set(texts).size).toBe(own.length)
      for (const text of texts) expect(text).toMatch(/^[A-Zh][^{]+[.]$/)
      for (const reason of [...none, 'meteor', null]) expect(keyOf(reason)).toBe('web.settings.connections.problem.other')
    }
  })

  test('is shown under the field it is about, and names the refused repository', () => {
    const url = 'https://git.example.com/team/lib.git'
    const one = (path: string, reason: string, more: object = {}) => refused([{ path, message: 'x', reason, ...more }])
    expect(gitLabRefusal(one('baseUrl', 'not_gitlab')).fieldProblems).toEqual({ address: { key: 'web.settings.git.gitlab.problem.notGitLab' } })
    expect(gitLabRefusal(one('body.token', 'personal_token')).fieldProblems).toEqual({ token: { key: 'web.settings.git.gitlab.problem.personalToken' } })
    // the form of a new token has no address and no repositories
    expect(gitLabRefusal(one('baseUrl', 'address_unknown'), true).fieldProblems).toEqual({ token: { key: 'web.settings.connections.problem.addressUnknown' } })
    const unknown = { key: 'web.settings.git.server.problem.repositoryUnknown', values: { url } }
    expect(gitServerRefusal(one('cloneUrls', 'repository_unknown', { url })).fieldProblems).toEqual({ repositories: unknown })
    expect(gitServerRefusal(one('cloneUrls', 'repository_unknown', { url }), true).fieldProblems).toEqual({ token: unknown })
    expect(gitServerRefusal(one('username', 'username_missing')).fieldProblems).toEqual({ username: { key: 'web.settings.git.server.usernameMissing' } })
    expect(repositoriesRefusal(one('token', 'token_refused')).fieldProblems).toEqual({ repositories: { key: 'web.settings.git.server.problem.tokenRefused' } })
  })

  test('that is about the network is no word about a field', () => {
    for (const reason of ['unreachable', 'too_many_requests']) {
      expect(gitLabRefusal(refused([{ path: 'baseUrl', message: 'x', reason }]))).toEqual({ key: gitLabProblemKey(reason) })
      expect(gitServerRefusal(refused([{ path: 'baseUrl', message: 'x', reason }]))).toEqual({ key: gitServerProblemKey(reason) })
    }
  })
})

describe('the webhook of GitLab', () => {
  test('is offered for GitLab and not for a server that is unknown or behind a relay', () => {
    const connection = { host: 'gitlab.com' } as GitConnection
    expect(hooksHostOf({ provider: 'gitlab', connection })).toBe('gitlab')
    expect(hooksHostOf({ provider: 'generic', connection })).toBeNull()
    expect(hooksHostOf({ provider: 'gitlab', connection: { ...connection, relay: {} } as GitConnection })).toBeNull()
  })

  test('has the address, the secret token and the steps, in the words of GitLab', () => {
    const html = render(createElement(HookValues, { host: 'gitlab', made: { url: 'https://nexgile.example.test/api/v1/webhooks/gitlab/1', secretToken: 'made-up-secret' } }))
    for (const text of ['webhooks/gitlab/1', 'made-up-secret', 'Secret token', 'Add new webhook', 'Merge request events', 'href="/guides/connect-gitlab"']) expect(html).toContain(text)
    expect(html.match(/<li>/g)).toHaveLength(4)
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\{\{|Bitbucket|Azure|pull request|service hook/i)
  })

  test('PRQ-3: one more event where the automatic review is on, at each host in its words', () => {
    const steps = (host: HooksHost, hasReview?: boolean) => render(createElement(HookValues, { host, hasReview, made: { url: 'https://nexgile.example.test/hook', secretToken: 'made-up-secret' } })).split('<li>').slice(1).map(step => step.replace(/<[^>]+>/g, ''))
    for (const [host, name] of [['gitlab', 'Comments'], ['azure_devops', 'Pull request commented on'], ['bitbucket', 'Comment created'], ['bitbucket_server', 'Comment added']] as const) {
      const [without, withReview] = [steps(host), steps(host, true)]
      expect([host, withReview.length]).toEqual([host, without.length])
      const more = withReview.filter((step, i) => step !== without[i])
      expect(more).toHaveLength(1)
      expect(more[0]).toContain(name)
      expect(more[0]).toContain('/nexgile fix')
      expect(without.join(' ')).not.toContain('/nexgile fix')
    }
  })

  test('a signing token is known by its form', () => {
    for (const token of ['whsec_bWFkZS11cC1zaWduaW5nLWtleQ==', ' whsec_bWFkZS11cA== ']) expect([token, isSigningToken(token)]).toEqual([token, true])
    for (const token of ['', 'whsec_', 'made-up-secret-token', 'whsec_with space']) expect([token, isSigningToken(token)]).toEqual([token, false])
  })
})

test('the guides can be shown, and have the names of the buttons, the fields and the refusals', () => {
  const git = (key: string) => `web.settings.git.${key}`
  const NAMES = {
    'connect-gitlab': [git('gitlab.connect'), ...Object.values(GITLAB_LABELS), git('gitlab.hooks.secret'), git('gitlab.hooks.signing.title'), git('gitlab.hooks.signing.save'), git('bitbucket.hooks.open'), git('bitbucket.hooks.make'), 'web.settings.connections.replaceCredential', git('sync')],
    'connect-git-server': [git('server.connect'), ...Object.values(GIT_SERVER_LABELS), git('server.add'), git('server.removeRepository'), git('relay.readOnly'), 'web.settings.connections.replaceCredential'],
  } as const
  for (const [id, names] of Object.entries(NAMES) as Array<[keyof typeof NAMES, readonly string[]]>) {
    const source = readFileSync(join(REPO, GUIDE_FILES[id]), 'utf8')
    expect(guideProblems(source)).toEqual([])
    expect(readGuide(source)?.title).toMatch(/^Connect .+ to Nexgile$/)
    for (const name of names) expect([id, name, source.includes(`**${en(name)}**`)]).toEqual([id, name, true])
  }
  // what the page says is wrong is in the guide in the same words
  const source = (id: keyof typeof NAMES) => readFileSync(join(REPO, GUIDE_FILES[id]), 'utf8')
  const beginning = (key: string) => `| ${en(git(key)).split(/[.,:]/)[0]!} |`
  for (const key of ['gitlab.problem.notGitLab', 'gitlab.problem.tokenRefused', 'gitlab.problem.scopeMissing', 'gitlab.problem.personalToken', 'gitlab.problem.noProject', 'gitlab.problem.alreadyConnected', 'host.problem.unreachable']) expect(source('connect-gitlab')).toContain(beginning(key))
  for (const key of ['server.problem.tokenRefused', 'host.problem.redirect', 'host.problem.unreachable']) expect(source('connect-git-server')).toContain(beginning(key))
})
