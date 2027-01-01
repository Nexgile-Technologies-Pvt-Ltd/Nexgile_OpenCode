/** What a message of a GitHub, GitLab or Linear webhook proves and which ticket it is about (JSY-2.1); Azure DevOps has its own test beside its webhooks. No database. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { createFakeGithubIssues, type FakeGithubIssues } from '../../../../test/fakes/fake-github-issues.ts'
import { createFakeGitlabIssues, type FakeGitlabIssues } from '../../../../test/fakes/fake-gitlab-issues.ts'
import { createFakeLinear, type FakeLinear } from '../../../../test/fakes/fake-linear.ts'
import { WEBHOOK_SENDERS } from '../webhook.ts'

const SECRET = 'made-up-secret'
const bytes = (text: string) => new TextEncoder().encode(text)

describe('GitHub', () => {
  const { header, check, json, ticketOf } = WEBHOOK_SENDERS.github_issues
  const URL_HERE = 'https://app.nexgile.test/api/v1/webhooks/github-issues/1'
  let github: FakeGithubIssues
  let project: { externalId: string; key: string }
  beforeEach(() => {
    github = createFakeGithubIssues()
    github.organisation('Contoso')
    project = { externalId: github.repository('Contoso/shop', { octavia: 'WRITE' }), key: 'shop' }
    github.repository('Contoso/other', { octavia: 'WRITE' })
  })

  test.each([false, true])('an issue, a comment and one below another; a pull request is none (as a form: %p)', (form) => {
    github.hook('Contoso/shop', { url: URL_HERE, secret: SECRET, form })
    const number = github.add('Contoso/shop', { title: 'Very secret title' })
    github.change('Contoso/shop', number, { title: 'Another title' })
    github.comment('Contoso/shop', number, { body: 'Very secret words' })
    const pull = github.pull('Contoso/shop', 'Not a ticket')
    github.comment('Contoso/shop', pull, { body: 'Looks good' })
    const messages = github.messages()
    expect(messages.length).toBeGreaterThanOrEqual(4)
    const about = messages.map((m) => {
      expect(m.url).toBe(URL_HERE)
      expect(check(bytes(m.body), m.headers[header.toLowerCase()] ?? null, SECRET)).toBe('valid')
      expect(check(bytes(m.body), m.headers[header.toLowerCase()] ?? null, 'another-secret')).not.toBe('valid')
      expect(check(bytes(`${m.body} `), m.headers[header.toLowerCase()] ?? null, SECRET)).not.toBe('valid')
      return ticketOf(JSON.parse(json(m.body)), project)
    })
    expect(new Set(about)).toEqual(new Set([String(number), null]))
  })

  test('a webhook of the whole organisation tells of other repositories, which are not ours', () => {
    const message = (name: string, rest: object) => ticketOf({ repository: { name }, ...rest }, project)
    expect(message('Shop', { issue: { number: 7 } })).toBe('7')
    expect(message('shop', { action: 'sub_issue_added', sub_issue: { number: 8 }, parent_issue: { number: 7 } })).toBe('8')
    expect(message('other', { issue: { number: 7 } })).toBeNull()
    expect(message('shop', { issue: { number: 7, pull_request: {} } })).toBeNull()
    for (const odd of [null, [], 'text', {}, { repository: { name: 'shop' } }, { repository: { name: 'shop' }, issue: { number: '1; drop' } }, { issue: { number: 7 } }]) expect(ticketOf(odd, project)).toBeNull()
  })
})

describe('GitLab', () => {
  const { header, check, ticketOf } = WEBHOOK_SENDERS.gitlab_issues
  const URL_HERE = 'https://app.nexgile.test/api/v1/webhooks/gitlab-issues/1'
  let gitlab: FakeGitlabIssues
  let project: { externalId: string; key: string }
  beforeEach(() => {
    gitlab = createFakeGitlabIssues()
    gitlab.group('contoso')
    project = { externalId: gitlab.project('contoso/shop', { rita: 'reporter' }), key: 'contoso/shop' }
  })

  test('an issue, a task and a comment, by the number among all of GitLab', () => {
    gitlab.hook('contoso/shop', { url: URL_HERE, secret: SECRET })
    const issue = gitlab.add('contoso/shop', { title: 'Very secret title' })
    const task = gitlab.add('contoso/shop', { title: 'A part of it', type: 'Task' })
    gitlab.comment(issue, { body: 'Very secret words' })
    const messages = gitlab.messages()
    const about = messages.map((m) => {
      expect(check(bytes(m.body), m.headers[header.toLowerCase()] ?? null, SECRET)).toBe('valid')
      expect(check(bytes(m.body), 'another-secret', SECRET)).not.toBe('valid')
      expect(check(bytes(m.body), null, SECRET)).not.toBe('valid')
      return ticketOf(JSON.parse(m.body), project)
    })
    expect(new Set(about)).toEqual(new Set([String(issue), String(task)]))
  })

  test('what is about something else: another project, a merge request, a push, or no message at all', () => {
    const here = { project: { id: Number(project.externalId) } }
    expect(ticketOf({ ...here, object_kind: 'incident', object_attributes: { id: 5 } }, project)).toBe('5')
    expect(ticketOf({ ...here, object_kind: 'note', merge_request: { id: 5 }, object_attributes: { id: 9 } }, project)).toBeNull()
    expect(ticketOf({ ...here, object_kind: 'merge_request', object_attributes: { id: 5 } }, project)).toBeNull()
    expect(ticketOf({ project: { id: 1 }, object_kind: 'issue', object_attributes: { id: 5 } }, project)).toBeNull()
    for (const odd of [null, [], 'text', {}, here, { ...here, object_kind: 'issue' }, { object_kind: 'issue', object_attributes: { id: 5 } }]) expect(ticketOf(odd, project)).toBeNull()
  })
})

describe('Linear', () => {
  const { header, check, ticketOf } = WEBHOOK_SENDERS.linear
  const URL_HERE = 'https://app.nexgile.test/api/v1/webhooks/linear/1'
  let linear: FakeLinear
  let project: { externalId: string; key: string }
  let secret = ''
  beforeEach(async () => {
    linear = createFakeLinear()
    project = { externalId: await linear.team('SHOP'), key: 'SHOP' }
    secret = await linear.hook('SHOP', URL_HERE)
  })

  test('an issue, a comment of it and one that goes to another team; the secret is the one that Linear thought of', () => {
    linear.add('SHOP', { title: 'Another one' })
    const issue = linear.add('SHOP', { title: 'Very secret title' })
    linear.comment(issue, 'Very secret words')
    linear.remove(issue)
    linear.restore(issue)
    linear.move(issue, 'OPS')
    linear.add('OPS', { title: 'Of another team' })
    const messages = linear.messages()
    const about = messages.map((m) => {
      const signed = m.headers[header.toLowerCase()] ?? null
      expect(m.url).toBe(URL_HERE)
      expect(check(bytes(m.body), signed, secret)).toBe('valid')
      expect(check(bytes(m.body), signed, SECRET)).not.toBe('valid')
      expect(check(bytes(`${m.body} `), signed, secret)).not.toBe('valid')
      for (const other of [null, '', 'x', `${signed}0`]) expect(check(bytes(m.body), other, secret)).not.toBe('valid')
      return ticketOf(JSON.parse(m.body), project)
    })
    expect(about.length).toBeGreaterThanOrEqual(5)
    expect(new Set(about)).toEqual(new Set(['1', '2']))
  })
})
