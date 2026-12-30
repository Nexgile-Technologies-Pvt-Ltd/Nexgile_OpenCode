/**
 * What somebody can change about a repository of the made-up GitHub (`fake-github-issues.ts`): a new one, its description and topics, who works there, its
 * labels and milestones, who has an issue, whether others can write in it. And the search in its code and its commits.
 *
 * - **A new repository** belongs to whoever has made it. A name that a repository had before is free again, and then the old address leads to the new one.
 * - **Whoever has no role** to say who works on an issue hears nothing of it: the answer is a success, and nothing has changed.
 * - **The search** knows the main branch, files of less than 384 KB, and what is older than some moments. Without a word in it, it refuses.
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/repos/repos, https://docs.github.com/en/rest/collaborators/collaborators,
 * https://docs.github.com/en/rest/issues/labels, https://docs.github.com/en/rest/issues/milestones, https://docs.github.com/en/rest/issues/assignees and
 * https://docs.github.com/en/rest/search/search#search-code. It was not compared with a real one.
 */
import type { GithubInside, GithubIssue, GithubPerson, GithubRepo, GithubRole, GithubToken } from './fake-github-issues.ts'
import type { Commit, File } from './fake-github-more.ts'
import { historyOf } from './fake-github-code.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

/** What stands about a repository beside its code. */
export interface GithubAbout {
  site: string
  topics: string[]
  hasWiki: boolean
  madeAt: number
  labels: Map<string, { color: string; about: string | null }>
  milestones: Map<number, { about: string | null; due: number | null; isClosed: boolean; by: GithubPerson; at: number }>
  /** Whoever works there and does not belong to the organisation, in small letters. */
  outside: Set<string>
  /** The issues in which only those with a role can write, and why. */
  locks: Map<number, string | null>
}
export const newAbout = (at: number): GithubAbout => ({ site: '', topics: [], hasWiki: true, madeAt: at, labels: new Map(), milestones: new Map(), outside: new Set(), locks: new Map() })

interface More {
  stamp(at: number): string
  paged<T>(items: readonly T[], url: URL, body?: (page: T[]) => unknown): SourceAnswer
  person(who: GithubPerson): object
  notFound(): SourceAnswer
  notFor(token: GithubToken): SourceAnswer
  mayRead(token: GithubToken, what: 'issues' | 'contents'): boolean
  mayWrite(token: GithubToken, what: 'issues' | 'administration'): boolean
  writes(repo: GithubRepo, who: GithubPerson): boolean
  fileOf(bytes: Uint8Array): File
  put(repo: GithubRepo, branch: string, change: ReadonlyMap<string, File | null>, message: string, by: GithubPerson, at: number): Commit
  repoBody(repo: GithubRepo, token: GithubToken): object
  commitBody(repo: GithubRepo, commit: Commit): object
}

/** Some of the templates that GitHub has. */
const IGNORES: Readonly<Record<string, string>> = { Node: 'node_modules/\ndist/\n', Python: '__pycache__/\n*.py[cod]\n', Java: '*.class\n' }
const LICENSES: Readonly<Record<string, string>> = { mit: 'MIT License\n', 'apache-2.0': 'Apache License\nVersion 2.0, January 2004\n', 'gpl-3.0': 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n' }
const REASONS = ['off-topic', 'too heated', 'resolved', 'spam']
/** A new repository has them already. */
const FIRST_LABELS = [['bug', 'd73a4a'], ['documentation', '0075ca'], ['duplicate', 'cfd3d7'], ['enhancement', 'a2eeef'], ['good first issue', '7057ff'], ['help wanted', '008672'], ['invalid', 'e4e669'], ['question', 'd876e3'], ['wontfix', 'ffffff']] as const
const COLOURS = ['d73a4a', '0075ca', 'cfd3d7', 'a2eeef', '7057ff', '008672', 'e4e669', 'd876e3']
/** "Only files smaller than 384 KB are searchable." */
const MOST_SEARCHED = 384 * 1024
const ROLES: ReadonlyArray<readonly [string, GithubRole]> = [['pull', 'READ'], ['triage', 'TRIAGE'], ['push', 'WRITE'], ['maintain', 'MAINTAIN'], ['admin', 'ADMIN']]
const rankOf = (role: GithubRole | null): number => ROLES.findIndex(([, one]) => one === role)

export function careOfGithub(inside: GithubInside, more: More) {
  const { address, now, problem, pathOf, roleOf } = inside
  const { stamp, paged, notFound, notFor } = more
  const invalid = (resource: string, field: string, code: string, message?: string): SourceAnswer => problem(422, 'Validation Failed', [{ resource, field, code, ...(message !== undefined && { message }) }])
  const bodyIn = (request: SourceRequest): Record<string, any> => (request.body.length === 0 ? {} : JSON.parse(new TextDecoder().decode(request.body)))
  const wrote = (at: string, said: string, by: GithubPerson) => inside.wrote(at, 'repository', said, by.login)

  // ── a new one, and what stands about it ──────────────────────────────────────

  function make(owner: string, request: SourceRequest, token: GithubToken): SourceAnswer {
    if (!more.mayWrite(token, 'administration')) return notFor(token)
    const place = inside.owners.get(owner.toLowerCase()) ?? { login: owner, organisation: false, owners: [], types: [], statuses: [], fields: [] }
    const isMember = [...inside.repos.values()].some((one) => one.owner === place && rankOf(roleOf(one, token.person)) >= rankOf('WRITE') && !one.code.care.outside.has(token.person.login.toLowerCase()))
    if (place.organisation && !isMember) return problem(403, 'You need admin access to the organization before adding a repository to it.')
    const body = bodyIn(request)
    // GitHub makes "-" of what it does not take in a name
    const name = String(body.name ?? '').replaceAll(/[^\w.-]+/g, '-')
    const failed = (field: string, message: string) => problem(422, 'Repository creation failed.', [{ resource: 'Repository', code: 'custom', field, message }])
    if (name === '' || name.length > 100) return failed('name', name === '' ? 'name is missing' : 'name is too long (maximum is 100 characters)')
    if (inside.repos.has(`${place.login}/${name}`.toLowerCase())) return failed('name', 'name already exists on this account')
    if ((body.description ?? '').length > 350) return failed('description', 'description cannot be more than 350 characters')
    if (body.gitignore_template !== undefined && !Object.hasOwn(IGNORES, body.gitignore_template)) return failed('gitignore_template', 'gitignore_template is unknown')
    if (body.license_template !== undefined && !Object.hasOwn(LICENSES, body.license_template)) return failed('license_template', 'license_template is unknown')
    const repo = inside.makeRepository(place, name, token.person)
    for (const [label, color] of FIRST_LABELS) repo.labels.add(label), repo.code.care.labels.set(label, { color, about: null })
    repo.hasIssues = body.has_issues !== false
    Object.assign(repo.code, { about: body.description || null, isPrivate: body.private === true })
    Object.assign(repo.code.care, { site: body.homepage ?? '', madeAt: now() })
    if (body.auto_init === true) {
      const files = { 'README.md': `# ${name}\n${body.description ?? ''}`, ...(body.gitignore_template && { '.gitignore': IGNORES[body.gitignore_template] }), ...(body.license_template && { LICENSE: LICENSES[body.license_template] }) }
      more.put(repo, repo.code.branch, new Map(Object.entries(files).map(([path, text]) => [path, more.fileOf(Buffer.from(String(text)))])), 'Initial commit', token.person, now())
    }
    wrote(pathOf(repo), `made, ${body.private === true ? 'private' : 'public'}`, token.person)
    return { status: 201, body: more.repoBody(repo, token) }
  }
  function change(repo: GithubRepo, request: SourceRequest, token: GithubToken): SourceAnswer {
    if (!more.mayWrite(token, 'administration')) return notFor(token)
    if (rankOf(roleOf(repo, token.person)) < rankOf('MAINTAIN')) return problem(403, 'Must have admin rights to Repository.')
    if (repo.code.isArchived) return problem(403, 'Repository was archived so is read-only.')
    const body = bodyIn(request)
    if ((body.description ?? '').length > 350) return invalid('Repository', 'description', 'custom', 'description cannot be more than 350 characters')
    const { description, homepage, has_issues: hasIssues, has_wiki: hasWiki, ...others } = body
    if (Object.keys(others).length > 0) throw new Error(`the made-up GitHub does not play ${Object.keys(others).join(', ')} of a repository`)
    if (description !== undefined) repo.code.about = description || null
    if (typeof hasIssues === 'boolean') repo.hasIssues = hasIssues
    if (homepage !== undefined) repo.code.care.site = homepage ?? ''
    if (typeof hasWiki === 'boolean') repo.code.care.hasWiki = hasWiki
    wrote(pathOf(repo), Object.keys(body).join(', '), token.person)
    return { status: 200, body: more.repoBody(repo, token) }
  }
  function remove(repo: GithubRepo, token: GithubToken): SourceAnswer {
    if (!more.mayWrite(token, 'administration')) return notFor(token)
    if (rankOf(roleOf(repo, token.person)) < rankOf('ADMIN')) return problem(403, 'Must have admin rights to Repository.')
    inside.repos.delete(pathOf(repo).toLowerCase())
    wrote(pathOf(repo), 'is gone', token.person)
    return { status: 204 }
  }
  function topics(repo: GithubRepo, request: SourceRequest, token: GithubToken): SourceAnswer {
    if (request.method === 'GET') return { status: 200, body: { names: repo.code.care.topics } }
    if (!more.mayWrite(token, 'administration')) return notFor(token)
    if (rankOf(roleOf(repo, token.person)) < rankOf('MAINTAIN')) return notFound()
    const names = bodyIn(request).names as unknown[]
    if (!Array.isArray(names) || names.length > 20 || names.some((one) => !/^[a-z0-9][a-z0-9-]{0,49}$/.test(String(one)))) return problem(422, "Validation Failed", [`Topics must start with a lowercase letter or number, consist of 50 characters or less, and can include hyphens.`])
    repo.code.care.topics = names.map(String)
    wrote(pathOf(repo), `topics ${names.join(', ')}`, token.person)
    return { status: 200, body: { names } }
  }
  function people(repo: GithubRepo, url: URL, token: GithubToken): SourceAnswer {
    if (!more.writes(repo, token.person)) return problem(403, 'Must have push access to view repository collaborators.')
    const least = rankOf(ROLES.find(([name]) => name === url.searchParams.get('permission'))?.[1] ?? 'READ')
    const all = [...repo.people].filter(([login, role]) => rankOf(role) >= least && (url.searchParams.get('affiliation') !== 'outside' || repo.code.care.outside.has(login))).map(([login, role]) => ({ who: inside.person(login), role }))
    return paged(all, url, (page) => page.map(({ who, role }) => ({ ...more.person(who), html_url: `${address}/${who.login}`, permissions: Object.fromEntries(ROLES.map(([name, one]) => [name, rankOf(role) >= rankOf(one)])), role_name: ({ READ: 'read', TRIAGE: 'triage', WRITE: 'write', MAINTAIN: 'maintain', ADMIN: 'admin' } as const)[role] })))
  }

  // ── labels and milestones ────────────────────────────────────────────────────

  const labelBody = (repo: GithubRepo, name: string) => { const { color = 'ededed', about = null } = repo.code.care.labels.get(name) ?? {}; return { id: 1, name, color, description: about, default: false } }
  function labels(repo: GithubRepo, request: SourceRequest, text: string, token: GithubToken): SourceAnswer {
    const there = [...repo.labels].find((one) => one.toLowerCase() === text.toLowerCase())
    if (request.method === 'GET') {
      if (!more.mayRead(token, 'issues')) return notFor(token)
      if (text === '') return paged([...repo.labels], request.url, (page) => page.map((one) => labelBody(repo, one)))
      return there === undefined ? notFound() : { status: 200, body: labelBody(repo, there) }
    }
    const goes = request.method === 'DELETE' && there !== undefined
    if (!goes && (request.method !== 'POST' || text !== '')) return notFound()
    if (!more.mayWrite(token, 'issues')) return notFor(token)
    if (!more.writes(repo, token.person)) return notFound()
    if (goes) {
      repo.labels.delete(there)
      repo.code.care.labels.delete(there)
      for (const issue of repo.issues) issue.labels = issue.labels.filter((one) => one !== there)
      wrote(pathOf(repo), `label ${there} is gone`, token.person)
      return { status: 204 }
    }
    const { name, color = COLOURS[repo.labels.size % COLOURS.length]!, description } = bodyIn(request) as { name?: string; color?: string; description?: string }
    if (typeof name !== 'string' || name.trim() === '') return invalid('Label', 'name', 'missing_field')
    if (name.length > 50) return invalid('Label', 'name', 'custom', 'name is too long (maximum is 50 characters)')
    if ([...repo.labels].some((one) => one.toLowerCase() === name.toLowerCase())) return invalid('Label', 'name', 'already_exists')
    if (!/^[0-9a-f]{6}$/i.test(color)) return invalid('Label', 'color', 'invalid')
    if ((description ?? '').length > 100) return invalid('Label', 'description', 'custom', 'description is too long (maximum is 100 characters)')
    repo.labels.add(name)
    repo.code.care.labels.set(name, { color, about: description ?? null })
    wrote(pathOf(repo), `label ${name}`, token.person)
    return { status: 201, body: labelBody(repo, name) }
  }
  /** GitHub keeps a day, and gives it back as midnight on its own coast. */
  const dueIn = (value: unknown): number | null => (typeof value === 'string' ? Date.parse(`${value.slice(0, 10)}T08:00:00Z`) : null)
  function milestoneBody(repo: GithubRepo, number: number) {
    const title = repo.milestones.find((one) => one.number === number)!.title
    const { about = null, due = null, isClosed = false, by = inside.person('octavia'), at = repo.code.care.madeAt } = repo.code.care.milestones.get(number) ?? {}
    const inIt = repo.issues.filter((one) => one.milestone === title)
    return {
      id: 1_000_000 + number, number, title, state: isClosed ? 'closed' : 'open', description: about, creator: more.person(by), open_issues: inIt.filter(({ state }) => state === 'open').length, closed_issues: inIt.filter(({ state }) => state === 'closed').length,
      created_at: stamp(at), updated_at: stamp(at), due_on: due === null ? null : stamp(due), closed_at: null, html_url: `${address}/${pathOf(repo)}/milestone/${number}`,
    }
  }
  function milestones(repo: GithubRepo, request: SourceRequest, text: string, token: GithubToken): SourceAnswer {
    const { method, url } = request
    const number = Number(text)
    const there = repo.milestones.find((one) => one.number === number)
    if (method === 'GET') {
      if (!more.mayRead(token, 'issues')) return notFor(token)
      if (text !== '') return there ? { status: 200, body: milestoneBody(repo, number) } : notFound()
      const state = url.searchParams.get('state') ?? 'open'
      return paged(repo.milestones.map((one) => milestoneBody(repo, one.number)).filter((one) => state === 'all' || one.state === state), url)
    }
    if (!more.mayWrite(token, 'issues')) return notFor(token)
    if (!inside.mayTriage(repo, token.person) || (method !== 'POST' && !there) || !['POST', 'PATCH', 'DELETE'].includes(method)) return notFound()
    if (method === 'DELETE') {
      repo.milestones = repo.milestones.filter((one) => one !== there)
      repo.code.care.milestones.delete(number)
      for (const issue of repo.issues) if (issue.milestone === there!.title) issue.milestone = null
      wrote(pathOf(repo), `milestone ${there!.title} is gone`, token.person)
      return { status: 204 }
    }
    const body = bodyIn(request)
    if (method === 'POST' && (typeof body.title !== 'string' || body.title === '')) return invalid('Milestone', 'title', 'missing_field')
    if (body.title !== undefined && repo.milestones.some((one) => one.title === body.title && one !== there)) return invalid('Milestone', 'title', 'already_exists')
    const one = there ?? { number: Math.max(0, ...repo.milestones.map((each) => each.number)) + 1, title: '' }
    if (!there) repo.milestones.push(one)
    const before = repo.code.care.milestones.get(one.number) ?? { about: null, due: null, isClosed: false, by: token.person, at: now() }
    if (body.title !== undefined) {
      for (const issue of repo.issues) if (there && issue.milestone === there.title) issue.milestone = body.title
      one.title = body.title
    }
    repo.code.care.milestones.set(one.number, { ...before, ...(body.description !== undefined && { about: body.description || null }), ...(body.due_on !== undefined && { due: dueIn(body.due_on) }), ...(body.state !== undefined && { isClosed: body.state === 'closed' }) })
    wrote(pathOf(repo), `milestone ${one.title}: ${Object.keys(body).join(', ')}`, token.person)
    return { status: there ? 200 : 201, body: milestoneBody(repo, one.number) }
  }

  // ── one issue ────────────────────────────────────────────────────────────────

  function assignees(issue: GithubIssue, request: SourceRequest, token: GithubToken): SourceAnswer {
    const { repo } = issue
    if (!more.mayWrite(token, 'issues')) return notFor(token)
    const named = (bodyIn(request).assignees as string[]).map((one) => inside.people.get(one.toLowerCase())).filter((one): one is GithubPerson => one !== undefined)
    // "Only users with push access can add assignees to an issue. Assignees are silently ignored otherwise."
    if (inside.mayTriage(repo, token.person)) {
      const before = issue.assignees
      const wanted = request.method === 'POST' ? [...before, ...named.filter((one) => !before.includes(one) && rankOf(roleOf(repo, one)) >= rankOf('TRIAGE'))] : before.filter((one) => !named.includes(one))
      if (wanted.length > 10) return problem(422, 'Validation Failed', [{ resource: 'Issue', field: 'assignees', code: 'custom', message: 'cannot have more than 10 assignees' }])
      if (wanted.length !== before.length) {
        inside.change(issue, { assignees: wanted.map(({ login }) => login) }, token.person)
        inside.wrote(`${pathOf(repo)}#${issue.number}`, 'edit', `assignees ${request.method === 'POST' ? '+' : '-'}${named.map(({ login }) => login).join(', ')}`, token.person.login)
      }
    }
    return { status: request.method === 'POST' ? 201 : 200, body: inside.issueBody(issue) }
  }
  function lock(issue: GithubIssue, request: SourceRequest, token: GithubToken): SourceAnswer {
    const { repo } = issue
    if (!more.mayWrite(token, 'issues')) return notFor(token)
    if (!more.writes(repo, token.person)) return problem(403, 'Must have push access to lock an issue.')
    const { locks } = repo.code.care
    if (request.method === 'DELETE') locks.delete(issue.number)
    else {
      const { lock_reason: reason } = bodyIn(request)
      if (reason !== undefined && !REASONS.includes(reason)) return problem(422, `Invalid request.\n\n${String(reason)} is not a member of ${JSON.stringify(REASONS)}.`)
      locks.set(issue.number, reason ?? null)
    }
    inside.wrote(`${pathOf(repo)}#${issue.number}`, 'edit', request.method === 'DELETE' ? 'unlocked' : `locked: ${locks.get(issue.number) ?? 'no reason'}`, token.person.login)
    return { status: 204 }
  }

  // ── the search ───────────────────────────────────────────────────────────────

  interface Asked { words: string[]; has: Map<string, string[]> }
  /** The older language of the search: words, and conditions with a name. The same condition twice widens it. */
  function askedIn(question: string): Asked {
    const [words, has]: [string[], Map<string, string[]>] = [[], new Map()]
    for (const [, name, value, phrase, word] of question.matchAll(/([a-z][a-z-]*):("[^"]*"|\S+)|"([^"]*)"|(\S+)/gi)) {
      if (name !== undefined) has.set(name.toLowerCase(), [...(has.get(name.toLowerCase()) ?? []), value!.replaceAll('"', '')])
      else words.push(phrase ?? word!)
    }
    return { words, has }
  }
  const flat = (text: string) => ` ${text.toLowerCase().replaceAll(/[^\p{L}\p{N}_]+/gu, ' ')} `
  const holds = (text: string, words: readonly string[]) => words.every((word) => flat(text).includes(flat(word)))
  function search(request: SourceRequest, what: 'code' | 'commits', token: GithubToken): SourceAnswer {
    const { url } = request
    const bad = (message: string) => problem(422, 'Validation Failed', [{ message, resource: 'Search', field: 'q', code: 'invalid' }])
    const { words, has } = askedIn(url.searchParams.get('q') ?? '')
    const known = what === 'code' ? ['repo', 'user', 'org', 'path', 'filename', 'extension', 'language'] : ['repo', 'user', 'org', 'author', 'committer-date']
    const strange = [...has.keys()].find((name) => !known.includes(name))
    if (strange !== undefined) return bad(`the made-up GitHub does not play the qualifier "${strange}"`)
    if (words.length === 0) return bad('The search must have at least one search term.')
    if (words.join(' ').length > 256) return bad('The search is longer than 256 characters.')
    if (Number(url.searchParams.get('page') ?? 1) * Number(url.searchParams.get('per_page') ?? 30) > 1_000) return problem(422, 'Only the first 1000 search results are available')
    const mine = [...inside.repos.values()].filter((repo) => inside.ofToken(repo, token))
    const [repos, owners] = [has.get('repo')?.map((one) => one.toLowerCase()) ?? [], [...(has.get('user') ?? []), ...(has.get('org') ?? [])].map((one) => one.toLowerCase())]
    const places = mine.filter((repo) => (repos.length === 0 && owners.length === 0) || repos.includes(pathOf(repo).toLowerCase()) || owners.includes(repo.owner.login.toLowerCase()))
    if (repos.length + owners.length > 0 && places.length === 0) return bad('The listed users and repositories cannot be searched either because the resources do not exist or you do not have permission to view them.')
    const from = now() - inside.searchBehindMs
    const heads = more.mayRead(token, 'contents') ? places.flatMap((repo) => { const head = [...historyOf(repo.code.branches.get(repo.code.branch))].find(({ at }) => at <= from); return head ? [{ repo, head }] : [] }) : []
    const page = (all: object[]) => paged(all, url, (items) => ({ total_count: all.length, incomplete_results: false, items }))
    if (what === 'commits') {
      const day = (sign: string) => has.get('committer-date')?.find((one) => one.startsWith(sign))?.slice(sign.length)
      const [since, until, author] = [Date.parse(day('>=') ?? '1970-01-01'), Date.parse(day('<=') ?? '9999-01-01'), has.get('author')?.[0]?.toLowerCase()]
      return page(heads.flatMap(({ repo, head }) => [...historyOf(head)].filter((one) => holds(one.message, words) && one.at >= since && one.at <= until && (author === undefined || one.by.login.toLowerCase() === author))
        .map((one) => ({ ...more.commitBody(repo, one), repository: { full_name: pathOf(repo) }, score: 1 }))))
    }
    const wantsParts = (request.headers.accept ?? '').includes('text-match')
    const [folder, name, ending, language] = ['path', 'filename', 'extension', 'language'].map((one) => has.get(one)?.[0]?.toLowerCase())
    const languages: Readonly<Record<string, string>> = { ts: 'typescript', js: 'javascript', md: 'markdown', py: 'python', csv: 'csv' }
    return page(heads.flatMap(({ repo, head }) => [...head.files].flatMap(([path, file]) => {
      const low = path.toLowerCase()
      const end = /\.([^./]+)$/.exec(low)?.[1] ?? ''
      if (file.bytes.length >= MOST_SEARCHED || file.isRepository || file.bytes.includes(0) || (folder !== undefined && !low.startsWith(`${folder}/`)) || (name !== undefined && low.split('/').at(-1) !== name) || (ending !== undefined && end !== ending) || (language !== undefined && languages[end] !== language)) return []
      const text = Buffer.from(file.bytes).toString()
      if (!holds(text, words)) return []
      const lines = text.split('\n')
      const at = Math.max(0, lines.findIndex((line) => words.some((word) => flat(line).includes(flat(word)))))
      const fragment = lines.slice(Math.max(0, at - 1), at + 2).join('\n').trim()
      return [{ name: path.split('/').at(-1), path, sha: file.sha, html_url: `${address}/${pathOf(repo)}/blob/${head.sha}/${path.split('/').map(encodeURIComponent).join('/')}`, repository: { full_name: pathOf(repo) }, score: 1, ...(wantsParts && { text_matches: [{ object_type: 'FileContent', property: 'content', fragment, matches: [] }] }) }]
    })))
  }

  return { make, change, remove, topics, people, labels, milestones, assignees, lock, search }
}
