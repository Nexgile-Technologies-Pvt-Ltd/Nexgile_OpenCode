/** What the walk of a review asks a made-up Git host for: a repository, what its people write there, and what the agent answered them. */
import type { FakeGithubHelpers, TestOrg } from '../support/fixtures.ts'
import { fakeGitlabRequest, fakeGitlabToken } from '../support/gitlab.ts'
import { stack } from '../support/stack.ts'
import { asOwner } from '../support/workspace.ts'
import type { Files } from './commit.ts'

/** The accounts of the two colleagues, and of somebody without any right there. */
export interface ReviewPeople {
  anna: string
  ben: string
  outsider: string
}

export interface ReviewHost {
  name: string
  people: ReviewPeople
  /** A repository with these files that both colleagues may push to; its id for a workspace. */
  repository(files: Files, message: string): Promise<string>
  /** The newest request, once there is one. */
  request(): Promise<{ number: number; branch: string } | undefined>
  files(): Promise<Files>
  below(login: string, body: string): Promise<unknown>
  beside(login: string, path: string, line: number, body: string): Promise<unknown>
  push(files: Files, message: string): Promise<unknown>
  /** A check of this name fails, with this to say. */
  fails(check: string, why: string): Promise<unknown>
  /** What the agent wrote, each with where it stands. */
  written(): Promise<string[]>
  /** What the two colleagues wrote that has no answer below it, where the host has conversations for all of it. */
  unanswered?(): Promise<string[]>
  commits(): Promise<string[]>
}

export function reviewAtGithub(org: TestOrg, github: FakeGithubHelpers): ReviewHost {
  const people: ReviewPeople = { anna: 'acme-admin', ben: 'acme-owner', outsider: 'max-from-outside' }
  let repo = ''
  const newest = async () => (await github.pullRequests(repo))[0]
  const number = async () => (await newest())!.number
  return {
    name: 'GitHub',
    people,
    async repository(files, message) {
      const { repositories: [repository] } = await github.installApp(org, { repositories: ['shop-demo'] })
      repo = repository!.fullName
      await github.pushCommit(repo, files, message, { replace: true })
      for (const login of [people.anna, people.ben]) await github.setCollaboratorRole(repo, login, 'write')
      return repository!.id
    },
    request: async () => {
      const one = await newest()
      return one && { number: one.number, branch: one.head.ref }
    },
    files: async () => github.readFiles(repo, (await newest())!.head.sha),
    below: async (login, body) => github.changePullRequest(repo, await number(), 'comment', { login, body }),
    beside: async (login, path, line, body) => github.changePullRequest(repo, await number(), 'beside', { path, line, login, body }),
    push: async (files, message) => github.pushToPullRequest(repo, await number(), files, message),
    fails: async (check, why) => github.changePullRequest(repo, await number(), 'checks', { name: check, conclusion: 'failure', title: why.split('\n')[0]!, summary: why }),
    written: async () => [
      ...(await github.reviewComments(repo, await number())).filter(one => one.in_reply_to_id).map(one => `beside the line: ${one.body}`),
      ...(await github.issueComments(repo, await number())).filter(one => !Object.values(people).includes(one.user?.login ?? '')).map(one => `under it: ${one.body}`),
    ],
    commits: async () => (await github.commits(repo, (await newest())!.head.ref)).map(({ commit }) => commit.message.split('\n')[0]!),
  }
}

interface Note { id: number; body: string; system: boolean; author: { username: string }; position?: { new_path: string; new_line: number } }

/** On GitLab the project is open to everybody in the company (`internal`), so that it counts there who may push. */
export function reviewAtGitlab(org: TestOrg): ReviewHost {
  const people: ReviewPeople = { anna: 'anna', ben: 'ben', outsider: 'max-from-outside' }
  let project = ''
  const command = async <T>(name: string, body: object): Promise<T> => {
    const answer = await fakeGitlabRequest('POST', `/_dev/${name}`, { body })
    if (answer.status !== 200) throw new Error(`the made-up GitLab answered ${name} with ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`)
    return answer.body as T
  }
  const read = async <T>(path: string): Promise<T> => {
    const answer = await fakeGitlabRequest('GET', `/api/v4/projects/${encodeURIComponent(project)}${path}`, { token: fakeGitlabToken() })
    if (answer.status !== 200) throw new Error(`the made-up GitLab answered ${path} with ${answer.status}`)
    return answer.body as T
  }
  const newest = async () => (await read<Array<{ iid: number; source_branch: string }>>('/merge_requests?state=all&per_page=100'))[0]
  const iid = async () => (await newest())!.iid
  const talks = async () => (await read<Array<{ notes: Note[] }>>(`/merge_requests/${await iid()}/discussions?per_page=100`)).map(({ notes }) => notes.filter(note => !note.system)).filter(notes => notes.length > 0)
  const ofPeople = (note: Note) => Object.values(people).includes(note.author.username)
  return {
    name: 'GitLab',
    people,
    async repository(files, message) {
      project = (await command<{ path: string }>('project', { project: `acme/platform/shop-${crypto.randomUUID().slice(0, 8)}`, visibility: 'internal' })).path
      await command('commit', { project, files, message })
      for (const username of [people.anna, people.ben]) await command('member', { project, username, role: 'developer' })
      const connected = await asOwner(org, client => client.call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token: fakeGitlabToken(), label: 'Our GitLab' } }))
      return connected.repositories.find(one => one.fullName === project)!.id
    },
    request: async () => {
      const one = await newest()
      return one && { number: one.iid, branch: one.source_branch }
    },
    async files() {
      const ref = encodeURIComponent((await newest())!.source_branch)
      const tree = await read<Array<{ path: string; type: string }>>(`/repository/tree?ref=${ref}&recursive=true&per_page=100`)
      const texts = tree.filter(one => one.type === 'blob').map(async ({ path }) => {
        const { content } = await read<{ content: string }>(`/repository/files/${encodeURIComponent(path)}?ref=${ref}`)
        return [path, Buffer.from(content, 'base64').toString('utf8')] as const
      })
      return Object.fromEntries(await Promise.all(texts))
    },
    below: async (author, body) => command('note', { project, iid: await iid(), author, body }),
    beside: async (author, path, line, body) => command('note', { project, iid: await iid(), author, path, line, body }),
    push: async (files, message) => command('commit', { project, branch: (await newest())!.source_branch, files, message }),
    fails: async (check, why) => command('pipeline', { project, iid: await iid(), jobs: [{ name: 'tests', stage: 'test', state: 'passed' }, { name: check, stage: 'test', state: 'failed', log: why }] }),
    async written() {
      return (await talks()).flatMap(([first, ...more]) => [first!, ...more].filter(note => !ofPeople(note)).map((note) => {
        const place = first!.position ? 'beside the line' : first === note ? 'under it' : `to ${first!.author.username}`
        return `${place}: ${note.body}`
      }))
    },
    unanswered: async () => (await talks()).filter(notes => [people.anna, people.ben].includes(notes[0]!.author.username) && notes.every(ofPeople)).map(notes => notes[0]!.body),
    commits: async () => (await read<Array<{ title: string }>>(`/repository/commits?ref_name=${encodeURIComponent((await newest())!.source_branch)}&per_page=20`)).map(one => one.title),
  }
}
