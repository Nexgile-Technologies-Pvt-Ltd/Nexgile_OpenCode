/** How the other servers answer, over the same repositories: with the fields and the paths of their documents, as far as an agent asks them. */
import type { Json, JsonObject } from '../contracts/index.ts'
import { inPages, type MadeUpComment, type MadeUpGitHost, type MadeUpPull, type RepositoryOnHost } from './host.ts'

export interface AskedOfFace { at: RepositoryOnHost; name: string; method: string; path: string; query: URLSearchParams; body: JsonObject }
export interface Face {
  url: string
  api: string
  /** The repository and the rest of the path, of a question to the programming interface. */
  find(path: string): { name: string; rest: string } | null
  /** The path of Git itself. */
  git(path: string): string | null
  answer(asked: AskedOfFace): Json | Response
}
const none = (): Response => Response.json({ message: 'Not Found' }, { status: 404 })
const talkOf = (one: MadeUpComment): string => String(one.id).padStart(40, 'a')
const threads = (pull: MadeUpPull): MadeUpComment[][] => pull.comments.filter((one) => one.answers === null).map((first) => [first, ...pull.comments.filter((one) => one.answers === first.id)])
const say = (at: RepositoryOnHost, pull: MadeUpPull, text: unknown, answers: number | null): MadeUpComment => at.comment(pull, { author: 'agent', text: String(text), file: null, line: null, answers })
const openOr = (at: RepositoryOnHost, asked: Parameters<RepositoryOnHost['open']>[0], show: (pull: MadeUpPull) => Json): Json | Response => {
  const opened = at.open(asked)
  return typeof opened === 'string' ? Response.json({ message: opened }, { status: 409 }) : show(opened)
}
const pullIn = (at: RepositoryOnHost, number: string | undefined): MadeUpPull | undefined => at.pulls.find((one) => one.number === number)
const named = (at: RepositoryOnHost, id: string): string => at.tipOf(id.replace('refs/heads/', '')) ?? id
const stands = (at: RepositoryOnHost, later: string, earlier: string): boolean => at.git.has(earlier) && at.git.isOn(named(at, later), named(at, earlier))

/** It stands at an address of its own, as the one of a company does. */
export const gitlabAt = (url: string): Face => ({
  url, api: `${url}/api/v4`,
  find: (path) => {
    const [, name, rest] = /^\/api\/v4\/projects\/([^/]+)\/(.*)$/.exec(path) ?? []
    return name === undefined ? null : { name: decodeURIComponent(name), rest: rest! }
  },
  git: (path) => /^\/(.+)\.git\//.exec(path)?.[1] ?? null,
  answer({ at, name, method, path, query, body }): Json | Response {
    const page = `${url}/${name}/-`
    const listed = (all: readonly Json[]): Response => {
      const { some, links } = inPages(all, query, `${url}/api/v4/projects/${encodeURIComponent(name)}/${path}`)
      return Response.json(some, { headers: links === null ? {} : { link: links } })
    }
    const pullOf = (one: MadeUpPull): JsonObject => ({ iid: Number(one.number), title: one.title, state: one.state === 'open' ? 'opened' : one.state, web_url: `${page}/merge_requests/${one.number}`, source_branch: one.branch, target_branch: one.into, sha: at.endOf(one), draft: false, has_conflicts: false })
    const [what, id, more, last, end] = path.split('/')
    if (what === 'issues') {
      const one = at.spec.issues?.find((each) => each.number === id)
      return one ? { iid: Number(one.number), title: one.title, description: one.text ?? null, state: 'opened', web_url: `${page}/issues/${id}` } : none()
    }
    if (what === 'merge_requests' && id === undefined) {
      if (method === 'POST') return openOr(at, { title: String(body.title), text: String(body.description), branch: String(body.source_branch), into: String(body.target_branch) }, pullOf)
      const all = at.pulls.filter((one) => one.branch === (query.get('source_branch') ?? one.branch) && (query.get('state') !== 'opened' || one.state === 'open')).map(pullOf)
      return listed(query.get('sort') === 'asc' ? all : all.reverse())
    }
    if (what === 'merge_requests') {
      const one = pullIn(at, id)
      if (!one) return none()
      if (more === undefined) return pullOf(one)
      if (more === 'pipelines') return [{ id: 7, sha: at.endOf(one), ref: `refs/merge-requests/${id}/head`, status: 'running' }]
      if (more === 'notes') return { id: say(at, one, body.body, null).id }
      if (more === 'discussions' && end === 'notes') return { id: say(at, one, body.body, threads(one).find(([first]) => talkOf(first!) === last)![0]!.id).id }
      return listed(threads(one).map((talk) => ({ id: talkOf(talk[0]!), notes: [...talk.map((each) => ({ id: each.id, author: { username: each.author }, body: each.text, created_at: each.at.toISOString(), system: false, resolved: false, ...(each.file !== null && { position: { new_path: each.file, new_line: each.line } }) })), { id: 900, author: { username: 'server' }, body: 'changed the title', created_at: one.at.toISOString(), system: true }] })))
    }
    const newest = at.pushes.at(-1)?.commit ?? ''
    if (what === 'pipelines' && id === undefined) return query.get('sha') === newest ? [{ id: 7, sha: newest, status: 'running' }] : []
    if (what === 'pipelines') return at.checksOf(newest).map((one) => ({ id: one.id, name: one.name, status: { running: 'running', green: 'success', red: 'failed' }[one.state], web_url: `${page}/jobs/${one.id}`, allow_failure: false }))
    if (what === 'jobs' && more === 'trace') return new Response(`${String.fromCharCode(27)}[0KPreparing\n${at.checkOf(Number(id))?.words ?? ''}\n`, { headers: { 'content-type': 'text/plain' } })
    if (what === 'repository' && last === 'statuses') return []
    if (what === 'repository' && last === 'refs') return at.git.has(more!) ? [...at.git.refs.keys()].filter((ref) => at.git.isOn(at.git.refs.get(ref)!, more!)).map((ref) => ({ type: 'branch', name: ref.replace('refs/heads/', '') })) : none()
    return none()
  },
})

const bitbucket: Face = {
  url: 'https://git.example.test', api: 'https://git.example.test/2.0',
  find: (path) => {
    const [, name, rest] = /^\/2\.0\/repositories\/([^/]+\/[^/]+)\/(.*)$/.exec(path) ?? []
    return name === undefined ? null : { name, rest: rest! }
  },
  git: (path) => /^\/(.+)\.git\//.exec(path)?.[1] ?? null,
  answer({ at, name, method, path, query, body }): Json | Response {
    const page = `https://git.example.test/${name}`
    // it says only the first letters of a commit here
    const pullOf = (one: MadeUpPull): JsonObject => ({ id: Number(one.number), title: one.title, state: one.state === 'open' ? 'OPEN' : 'MERGED', links: { html: { href: `${page}/pull-requests/${one.number}` } }, source: { branch: { name: one.branch }, commit: { hash: at.endOf(one).slice(0, 12) } }, destination: { branch: { name: one.into } } })
    const [what, id, more] = path.split('/')
    /** Each page names the address of the next one, and one that is asked to hold more than it can says no. */
    const listed = (all: Json[], most = 100): Json | Response => {
      const [size, nth] = [Number(query.get('pagelen') ?? 10), Number(query.get('page') ?? 1)]
      if (size > most) return Response.json({ type: 'error', error: { message: 'Invalid pagelen' } }, { status: 400 })
      const wanted = query.get('sort') === '-created_on' ? all.toReversed() : all
      const asked = new URLSearchParams([...query].filter(([of]) => of !== 'page'))
      return { values: wanted.slice((nth - 1) * size, nth * size), ...(nth * size < all.length && { next: `https://git.example.test/2.0/repositories/${name}/${path}?${asked}&page=${nth + 1}` }) }
    }
    if (what === 'pullrequests' && id === undefined) {
      if (method === 'POST') return openOr(at, { title: String(body.title), text: String(body.description), branch: String((body.source as { branch: { name: string } }).branch.name), into: String((body.destination as { branch: { name: string } }).branch.name) }, pullOf)
      const q = query.get('q') ?? ''
      const branch = /source\.branch\.name = "([^"]+)"/.exec(q)?.[1]
      return listed(at.pulls.filter((one) => (branch === undefined || one.branch === branch) && (q.includes('MERGED') || one.state === 'open')).map(pullOf), 50)
    }
    if (what === 'pullrequests') {
      const one = pullIn(at, id)
      if (!one) return none()
      if (more === undefined) return pullOf(one)
      if (method === 'POST') {
        const made = say(at, one, (body.content as { raw: string }).raw, (body.parent as { id: number } | undefined)?.id ?? null)
        return { id: made.id, links: { html: { href: `${page}/pull-requests/${id}#comment-${made.id}` } } }
      }
      const all: Json[] = one.comments.map((each) => ({ id: each.id, user: { nickname: each.author }, content: { raw: each.text }, created_on: each.at.toISOString(), deleted: each.isGone === true, ...(each.file !== null && { inline: { path: each.file, to: each.line } }) }))
      return listed(all)
    }
    if (what === 'commit') return { values: at.checksOf(id!).map((one) => ({ key: one.name, name: one.name, state: { running: 'INPROGRESS', green: 'SUCCESSFUL', red: 'FAILED' }[one.state], url: `${page}/builds/${one.id}`, description: one.words })) }
    if (what === 'commits') return { values: stands(at, query.get('exclude')!, query.get('include')!) ? [] : [{ hash: query.get('include') }] }
    return none()
  },
}

const bitbucket_server: Face = {
  url: 'https://git.example.test', api: 'https://git.example.test/rest',
  find: (path) => {
    const [, project, name, rest] = /^\/rest\/api\/1\.0\/projects\/([^/]+)\/repos\/([^/]+)\/(.*)$/.exec(path) ?? []
    // how a commit is belongs to no repository there
    const commit = /^\/rest\/build-status\/1\.0\/commits\/(.+)$/.exec(path)?.[1]
    return commit === undefined ? (project === undefined ? null : { name: `${project}/${name}`, rest: rest! }) : { name: 'acme/shop', rest: `status/${commit}` }
  },
  git: (path) => /^\/scm\/(.+)\.git\//.exec(path)?.[1] ?? null,
  answer({ at, name, method, path, query, body }): Json | Response {
    const [project, repo] = name.split('/')
    const page = `https://git.example.test/projects/${project}/repos/${repo}/pull-requests`
    const listed = (all: Json[]): Json => {
      const [start, limit] = [Number(query.get('start') ?? 0), Math.min(Number(query.get('limit') ?? 25), 1_000)]
      const [values, isLastPage] = [all.slice(start, start + limit), start + limit >= all.length]
      return { values, isLastPage, size: values.length, ...(!isLastPage && { nextPageStart: start + limit }) }
    }
    const pullOf = (one: MadeUpPull): JsonObject => ({ id: Number(one.number), title: one.title, state: one.state === 'open' ? 'OPEN' : 'MERGED', links: { self: [{ href: `${page}/${one.number}` }] }, fromRef: { id: `refs/heads/${one.branch}`, displayId: one.branch, latestCommit: at.endOf(one) }, toRef: { displayId: one.into } })
    const commentOf = (one: MadeUpComment, pull: MadeUpPull): JsonObject => ({ id: one.id, author: { name: one.author, displayName: one.author }, text: one.text, createdDate: one.at.getTime(), state: 'OPEN', comments: pull.comments.filter((each) => each.answers === one.id).map((each) => commentOf(each, pull)) })
    const [what, id, more] = path.split('/')
    if (what === 'status') return listed(at.checksOf(id!).map((one) => ({ key: one.name, name: one.name, state: { running: 'INPROGRESS', green: 'SUCCESSFUL', red: 'FAILED' }[one.state], url: `${page}/${one.id}`, description: one.words })))
    if (what === 'pull-requests' && id === undefined) {
      if (method === 'POST') return openOr(at, { title: String(body.title), text: String(body.description), branch: String((body.fromRef as { id: string }).id).replace('refs/heads/', ''), into: String((body.toRef as { id: string }).id).replace('refs/heads/', '') }, pullOf)
      return listed(at.pulls.filter((one) => (query.get('at') === null || `refs/heads/${one.branch}` === query.get('at')) && (query.get('state') === 'ALL' || one.state === 'open')).reverse().map(pullOf))
    }
    if (what === 'pull-requests') {
      const one = pullIn(at, id)
      if (!one) return none()
      if (more === undefined) return pullOf(one)
      if (more === 'merge') return { canMerge: true, conflicted: false }
      if (more === 'comments') return { id: say(at, one, body.text, (body.parent as { id: number } | undefined)?.id ?? null).id }
      return listed([...one.comments.toReversed().map((each) => ({ action: 'COMMENTED', comment: commentOf(each, one), ...(each.file !== null && { commentAnchor: { path: each.file, line: each.line } }) })), { action: 'OPENED' }])
    }
    if (what === 'commits') return listed(stands(at, query.get('since')!, query.get('until')!) ? [] : [{ id: query.get('until') }])
    return none()
  },
}

const azure_devops: Face = {
  url: 'https://git.example.test/acme', api: 'https://git.example.test/acme',
  find: (path) => {
    const [, project, repo, rest] = /^\/acme\/([^/]+)\/_apis\/git\/repositories\/([^/]+)\/(.*)$/.exec(path) ?? []
    const [, other, area] = /^\/acme\/([^/]+)\/_apis\/(?!git\/)(.*)$/.exec(path) ?? []
    return project !== undefined ? { name: `${decodeURIComponent(project)}/${repo}`, rest: rest! } : other !== undefined ? { name: `${decodeURIComponent(other)}/shop`, rest: area! } : null
  },
  git: (path) => {
    const [, project, repo] = /^\/acme\/([^/]+)\/_git\/([^/]+)\//.exec(path) ?? []
    return project === undefined ? null : `${decodeURIComponent(project)}/${repo}`
  },
  answer({ at, method, path, query, body }): Json | Response {
    if (!/^7\.1/.test(query.get('api-version') ?? '')) return Response.json({ message: 'No api-version was given.' }, { status: 400 })
    const listed = (value: Json[]): Json => ({ value, count: value.length })
    const pullOf = (one: MadeUpPull): JsonObject => ({ pullRequestId: Number(one.number), title: one.title, status: one.state === 'open' ? 'active' : 'completed', sourceRefName: `refs/heads/${one.branch}`, targetRefName: `refs/heads/${one.into}`, lastMergeSourceCommit: { commitId: at.endOf(one) }, isDraft: false, mergeStatus: 'succeeded', repository: { project: { id: 'p-1' } } })
    const [what, id, more, last, end] = path.split('/')
    if (what === 'wit') {
      const one = at.spec.issues?.find((each) => each.number === more)
      return one ? { id: Number(one.number), fields: { 'System.Title': one.title, 'System.State': 'New', 'System.Description': `<div>${one.text ?? ''}</div>` }, _links: { html: { href: `https://git.example.test/acme/_workitems/edit/${more}` } } } : none()
    }
    if (/^pullrequests$/i.test(what!) && id === undefined) {
      if (method === 'POST') return openOr(at, { title: String(body.title), text: String(body.description), branch: String(body.sourceRefName).replace('refs/heads/', ''), into: String(body.targetRefName).replace('refs/heads/', '') }, pullOf)
      const branch = query.get('searchCriteria.sourceRefName')
      return listed(at.pulls.filter((one) => (branch === null || `refs/heads/${one.branch}` === branch) && (query.get('searchCriteria.status') === 'all' || one.state === 'open')).reverse().slice(0, Number(query.get('$top') ?? 101)).map(pullOf))
    }
    if (/^pullrequests$/i.test(what!)) {
      const one = pullIn(at, id)
      if (!one) return none()
      if (more === undefined) return pullOf(one)
      if (more === 'statuses') return listed([])
      if (method === 'POST' && end === 'comments') return { id: say(at, one, body.content, Number(last)).id }
      if (method === 'POST') return { id: say(at, one, (body.comments as Array<{ content: string }>)[0]!.content, null).id, comments: [{ id: 1 }] }
      return listed(threads(one).map((talk) => ({ id: talk[0]!.id, status: 'active', ...(talk[0]!.file !== null && { threadContext: { filePath: `/${talk[0]!.file}`, rightFileStart: { line: talk[0]!.line } } }), comments: talk.map((each, nth) => ({ id: nth + 1, author: { displayName: each.author }, content: each.text, publishedDate: each.at.toISOString(), commentType: 'text' })) })))
    }
    if (what === 'policy') return listed([])
    if (what === 'build' && more === undefined) {
      const commit = at.tipOf(query.get('branchName')!.replace('refs/heads/', '')) ?? ''
      return listed(at.checksOf(commit).map((one) => ({ id: one.id, definition: { name: one.name }, sourceVersion: commit, status: one.state === 'running' ? 'inProgress' : 'completed', result: { running: null, green: 'succeeded', red: 'failed' }[one.state], _links: { web: { href: `https://git.example.test/acme/build/${one.id}` } } })))
    }
    if (what === 'build' && last === 'timeline') return { records: [{ type: 'Task', name: 'node --test', result: 'failed', issues: [{ type: 'error', message: at.checkOf(Number(more))?.words ?? '' }], log: { id: 3 } }] }
    if (what === 'build') return new Response('2027-02-01T09:00:00.0000000Z ##[error]Bash exited with code 1.\n', { headers: { 'content-type': 'text/plain' } })
    if (what === 'commits') return listed([])
    if (what === 'diffs') return { commonCommit: stands(at, query.get('baseVersion')!, query.get('targetVersion')!) ? query.get('targetVersion')! : 'f'.repeat(40) }
    return none()
  },
}

export const FACES: Readonly<Partial<Record<string, Face>>> = { gitlab: gitlabAt('https://git.example.test'), bitbucket, bitbucket_server, azure_devops }

/** The same repositories behind the paths of another server. */
export const answersAs = (host: MadeUpGitHost, face: Face) => async (request: Request): Promise<Response> => {
  const { pathname, search, searchParams } = new URL(request.url)
  const post = request.method === 'POST'
  const git = face.git(pathname)
  if (git !== null) {
    const what = /(info\/refs|git-upload-pack|git-receive-pack)$/.exec(pathname)?.[1]
    return host.fetch(`https://git.example.test/${git}.git/${what}${search}`, { method: request.method, headers: request.headers, ...(post && { body: await request.arrayBuffer() }) })
  }
  const found = face.find(pathname)
  const at = found && host.repository(found.name)
  if (!at) return none()
  const answer = face.answer({ at, name: found.name, method: request.method, path: found.rest, query: searchParams, body: post ? ((await request.json()) as JsonObject) : {} })
  return answer instanceof Response ? answer : Response.json(answer, { status: post ? 201 : 200 })
}
