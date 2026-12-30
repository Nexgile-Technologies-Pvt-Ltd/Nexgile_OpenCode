/**
 * Releases of the made-up GitHub (`fake-github-issues.ts`) with their files, and the stores behind its links.
 *
 * - **A draft** is there for whoever may write, and has no tag. The tag comes when it is published, at the commit that the release names.
 * - **A file** goes to a host of its own, and gets another name when its own has signs that GitHub does not like. Reading it leads to a store.
 * - **A store** takes the link and nothing else: a sign-in beside it is refused, and the link ends after a minute. The one for logs is of another vendor
 *   and gives a part of a file, though not "the last so many bytes".
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/releases/releases, https://docs.github.com/en/rest/releases/assets and
 * https://learn.microsoft.com/en-us/rest/api/storageservices/specifying-the-range-header-for-blob-service-operations. It was not compared with a real one.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { GithubInside, GithubPerson, GithubRepo, GithubToken } from './fake-github-issues.ts'
import type { Commit, Pull } from './fake-github-more.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

export interface ReleaseFile {
  id: number
  name: string
  label: string | null
  type: string
  bytes: Uint8Array
  /** "starter": its upload has broken off. */
  state: 'uploaded' | 'starter'
  by: GithubPerson
  at: number
  downloads: number
}
export interface Release {
  id: number
  tag: string
  target: string
  name: string | null
  body: string
  isDraft: boolean
  isPreview: boolean
  isLatest: boolean
  by: GithubPerson
  at: number
  changedAt: number
  publishedAt: number | null
  files: ReleaseFile[]
}

export const STORES = { files: 'release-assets.githubusercontent.com', logs: 'productionresultssa0.blob.core.windows.net' } as const
/** "The link expires after 1 minute." */
const LINK_MS = 60_000

/** The bytes behind the links that GitHub gives. */
export function githubStores(now: () => number) {
  const links = new Map<string, { bytes: Uint8Array; type: string; name: string; until: number }>()
  const refused = (status: number, code: string): SourceAnswer => ({ status, headers: { 'content-type': 'application/xml' }, body: `<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code></Error>` })
  return {
    lead(store: keyof typeof STORES, name: string, type: string, bytes: Uint8Array): SourceAnswer {
      const key = randomUUID()
      links.set(key, { bytes, type, name, until: now() + LINK_MS })
      return { status: 302, headers: { location: `https://${STORES[store]}/${key}/${encodeURIComponent(name)}?sig=made-up-${key.slice(0, 8)}` } }
    },
    answer({ method, url, headers, host }: SourceRequest & { host?: string }): SourceAnswer {
      const found = links.get(url.pathname.split('/')[1] ?? '')
      if (!found || method !== 'GET') return refused(404, 'BlobNotFound')
      if (headers.authorization !== undefined) return refused(400, 'InvalidAuthenticationInfo')
      if (found.until <= now() || url.searchParams.get('sig') !== `made-up-${url.pathname.split('/')[1]!.slice(0, 8)}`) return refused(403, 'AuthenticationFailed')
      const said = { 'content-type': found.type, 'content-disposition': `attachment; filename="${encodeURIComponent(found.name)}"` }
      const [, from, to] = (host ?? url.host) === STORES.logs ? (/^bytes=(\d+)-(\d*)$/.exec(headers.range ?? '') ?? []) : []
      if (from === undefined) return { status: 200, headers: said, body: found.bytes }
      const [first, last] = [Number(from), Math.min(found.bytes.length - 1, to === '' ? Number.MAX_SAFE_INTEGER : Number(to))]
      if (first >= found.bytes.length) return { ...refused(416, 'InvalidRange'), headers: { 'content-range': `bytes */${found.bytes.length}` } }
      return { status: 206, headers: { ...said, 'content-range': `bytes ${first}-${last}/${found.bytes.length}` }, body: found.bytes.subarray(first, last + 1) }
    },
  }
}
export type GithubStores = ReturnType<typeof githubStores>

interface More {
  stores: GithubStores
  stamp(at: number): string
  person(who: GithubPerson): object
  paged<T>(items: readonly T[], url: URL, body?: (page: T[]) => unknown): SourceAnswer
  notFound(): SourceAnswer
  notFor(token: GithubToken): SourceAnswer
  mayRead(token: GithubToken, what: 'contents'): boolean
  mayWrite(token: GithubToken, what: 'contents'): boolean
  writes(repo: GithubRepo, who: GithubPerson): boolean
  commitAt(repo: GithubRepo, ref: string | null): Commit | undefined
  newId(): number
}

/** "GitHub renames asset filenames that have special characters, non-alphanumeric characters, and leading or trailing periods." */
const nameOf = (name: string): string => name.replaceAll(/[^\w.@+-]+/g, '.').replaceAll(/\.{2,}/g, '.').replaceAll(/^\.+|\.+$/g, '')

export function releasesOfGithub(inside: GithubInside, more: More) {
  const { address, api, now, problem, pathOf } = inside
  const { stamp, person, paged, notFound, notFor } = more
  const invalid = (field: string, code = 'invalid') => problem(422, 'Validation Failed', [{ resource: 'Release', code, field }])

  const fileBody = (repo: GithubRepo, one: ReleaseFile, tag: string) => ({
    id: one.id, node_id: `RA_${one.id}`, url: `${api}/repos/${pathOf(repo)}/releases/assets/${one.id}`, browser_download_url: `${address}/${pathOf(repo)}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(one.name)}`, name: one.name, label: one.label ?? '', state: one.state,
    content_type: one.type, size: one.bytes.length, digest: one.state === 'uploaded' ? `sha256:${createHash('sha256').update(one.bytes).digest('hex')}` : null, download_count: one.downloads, created_at: stamp(one.at), updated_at: stamp(one.at), uploader: person(one.by),
  })
  const body = (repo: GithubRepo, one: Release) => {
    const commit = more.commitAt(repo, repo.code.git.tags.has(one.tag) ? `refs/tags/${one.tag}` : one.target)
    return {
      id: one.id, node_id: `RE_${one.id}`, url: `${api}/repos/${pathOf(repo)}/releases/${one.id}`, html_url: `${address}/${pathOf(repo)}/releases/tag/${one.isDraft ? `untagged-${one.id.toString(16)}` : encodeURIComponent(one.tag)}`, assets_url: `${api}/repos/${pathOf(repo)}/releases/${one.id}/assets`,
      upload_url: `https://uploads.github.com/repos/${pathOf(repo)}/releases/${one.id}/assets{?name,label}`, tag_name: one.tag, target_commitish: one.target, name: one.name, body: one.body, draft: one.isDraft, prerelease: one.isPreview, immutable: false, author: person(one.by),
      // "the date of the commit used for the release, and not the date when the release was drafted or published"
      created_at: stamp(commit?.at ?? one.at), updated_at: stamp(one.changedAt), published_at: one.publishedAt === null ? null : stamp(one.publishedAt), assets: one.files.map((file) => fileBody(repo, file, one.tag)), tarball_url: null, zipball_url: null,
    }
  }
  function publish(repo: GithubRepo, one: Release, by: GithubPerson, at = now()): SourceAnswer | null {
    if (repo.code.releases.some((other) => other !== one && !other.isDraft && other.tag === one.tag)) return invalid('tag_name', 'already_exists')
    const commit = more.commitAt(repo, repo.code.git.tags.has(one.tag) ? `refs/tags/${one.tag}` : one.target)
    if (!commit) return invalid('target_commitish')
    repo.code.git.tags.set(one.tag, repo.code.git.tags.get(one.tag) ?? commit)
    Object.assign(one, { isDraft: false, publishedAt: at, changedAt: at })
    inside.wrote(`${pathOf(repo)}@${one.tag}`, 'release', `published${one.isPreview ? ' as a preview' : ''}: ${one.name ?? ''}`, by.login)
    inside.tell('release', repo, { action: 'published', release: body(repo, one) }, by)
    return null
  }
  /** "Automatically generated release notes": the pull requests that came in since the release before. */
  function notes(repo: GithubRepo, given: Record<string, unknown>): SourceAnswer {
    const { tag_name: tag, target_commitish: target, previous_tag_name: previous } = given
    if (typeof tag !== 'string' || tag === '') return invalid('tag_name', 'missing_field')
    if (!repo.code.git.tags.has(tag) && target !== undefined && !more.commitAt(repo, String(target))) return problem(422, 'Validation Failed', ['Invalid target_commitish parameter'])
    if (previous !== undefined && !repo.code.git.tags.has(String(previous))) return problem(422, 'Validation Failed', ['Invalid previous_tag parameter'])
    const before = repo.code.releases.filter((one) => !one.isDraft && one.tag !== tag && (previous === undefined || one.tag === previous)).sort((a, b) => b.publishedAt! - a.publishedAt!)[0]
    const merged = [...repo.code.pulls].filter((one): one is [number, Pull & { mergedAt: number }] => one[1].mergedAt !== null && one[1].mergedAt > (before?.publishedAt ?? 0)).sort((a, b) => a[1].mergedAt - b[1].mergedAt)
    const lines = merged.map(([number]) => { const { title, by } = repo.issues.find((one) => one.number === number)!; return `* ${title} by @${by.login} in ${address}/${pathOf(repo)}/pull/${number}` })
    const since = previous ?? before?.tag
    const end = `**Full Changelog**: ${address}/${pathOf(repo)}/${since === undefined ? `commits/${tag}` : `compare/${String(since)}...${tag}`}`
    return { status: 200, body: { name: tag, body: [...(lines.length > 0 ? ["## What's Changed", ...lines, '', ''] : []), end].join('\n') } }
  }
  function upload(repo: GithubRepo, one: Release, request: SourceRequest, token: GithubToken): SourceAnswer {
    const [name, label] = [nameOf(request.url.searchParams.get('name') ?? ''), request.url.searchParams.get('label')]
    const bad = (code: string, field: string) => problem(422, 'Validation Failed', [{ resource: 'ReleaseAsset', code, field }])
    if (name === '') return bad('missing_field', 'name')
    if (request.body.length === 0) return problem(400, 'Bad Content-Length: 0')
    if (one.files.some((file) => file.name.toLowerCase() === name.toLowerCase())) return bad('already_exists', 'name')
    const file: ReleaseFile = { id: more.newId(), name, label, type: request.headers['content-type'] ?? 'application/octet-stream', bytes: Uint8Array.from(request.body), state: 'uploaded', by: token.person, at: now(), downloads: 0 }
    one.files.push(file)
    one.changedAt = now()
    inside.wrote(`${pathOf(repo)}@${one.tag}`, 'release', `file ${name}${one.isDraft ? '' : ' to a published one'}`, token.person.login)
    return { status: 201, body: fileBody(repo, file, one.tag) }
  }

  function answer(repo: GithubRepo, request: SourceRequest, below: string, token: GithubToken, isUpload: boolean): SourceAnswer {
    const { method, url } = request
    if (!more.mayRead(token, 'contents')) return notFor(token)
    const all = repo.code.releases
    const mayWrite = more.mayWrite(token, 'contents') && more.writes(repo, token.person)
    const seen = all.filter((one) => !one.isDraft || mayWrite).sort((a, b) => Number(b.isDraft) - Number(a.isDraft) || b.at - a.at)
    const [, id, part] = /^\/(\d+)(\/assets)?$/.exec(below) ?? []
    const [, tag] = /^\/tags\/(.+)$/.exec(below) ?? []
    const fileId = /^\/assets\/(\d+)$/.exec(below)?.[1]
    if (method === 'GET') {
      if (below === '') return paged(seen, url, (page) => page.map((one) => body(repo, one)))
      // "Get a published release with the specified tag"
      const one = tag !== undefined ? seen.find((each) => !each.isDraft && each.tag === decodeURIComponent(tag)) : below === '/latest' ? seen.find((each) => !each.isDraft && !each.isPreview) : seen.find((each) => String(each.id) === id)
      if (one && fileId === undefined) return part === undefined ? { status: 200, body: body(repo, one) } : paged(one.files, url, (page) => page.map((file) => fileBody(repo, file, one.tag)))
      const of = seen.find(({ files }) => files.some((file) => String(file.id) === fileId))
      const file = of?.files.find((each) => String(each.id) === fileId)
      if (!of || !file) return notFound()
      if (!/octet-stream/.test(request.headers.accept ?? '')) return { status: 200, body: fileBody(repo, file, of.tag) }
      file.downloads++
      return more.stores.lead('files', file.name, file.type, file.bytes)
    }
    if (!more.mayWrite(token, 'contents')) return notFor(token)
    if (!mayWrite) return notFound()
    if (repo.code.isArchived) return problem(403, 'Repository was archived so is read-only.')
    const one = all.find((each) => String(each.id) === id)
    if (isUpload) return one && part !== undefined && method === 'POST' ? upload(repo, one, request, token) : notFound()
    const given = JSON.parse(new TextDecoder().decode(request.body) || '{}') as Record<string, unknown>
    if (below === '/generate-notes' && method === 'POST') return notes(repo, given)
    if (fileId !== undefined && method === 'DELETE') {
      const of = all.find(({ files }) => files.some((file) => String(file.id) === fileId))
      if (!of) return notFound()
      const file = of.files.find((each) => String(each.id) === fileId)!
      of.files = of.files.filter((each) => each !== file)
      inside.wrote(`${pathOf(repo)}@${of.tag}`, 'release', `file ${file.name} is gone`, token.person.login)
      return { status: 204 }
    }
    if (method === 'POST' && below === '') {
      if (typeof given.tag_name !== 'string' || given.tag_name === '') return invalid('tag_name', 'missing_field')
      const made: Release = {
        id: more.newId(), tag: given.tag_name, target: String(given.target_commitish ?? repo.code.branch), name: typeof given.name === 'string' ? given.name : null, body: String(given.body ?? ''), isDraft: true, isPreview: given.prerelease === true, isLatest: false, by: token.person, at: now(), changedAt: now(), publishedAt: null, files: [],
      }
      if (given.draft !== true) { const no = publish(repo, made, token.person); if (no) return no }
      else inside.wrote(`${pathOf(repo)}@${made.tag}`, 'release', `draft: ${made.name ?? ''}`, token.person.login)
      all.push(made)
      return { status: 201, body: body(repo, made) }
    }
    if (!one || part !== undefined) return notFound()
    if (method === 'DELETE') {
      repo.code.releases = all.filter((each) => each !== one)
      inside.wrote(`${pathOf(repo)}@${one.tag}`, 'release', `${one.isDraft ? 'draft' : 'published one'} is gone`, token.person.login)
      return { status: 204 }
    }
    if (method !== 'PATCH') return notFound()
    const isPreview = typeof given.prerelease === 'boolean' ? given.prerelease : one.isPreview
    // "Drafts and prereleases cannot be set as latest."
    if (given.make_latest === 'true' && (isPreview || (given.draft ?? one.isDraft) === true)) return invalid('make_latest')
    const before = { ...one }
    Object.assign(one, {
      ...(typeof given.tag_name === 'string' && { tag: given.tag_name }), ...(typeof given.target_commitish === 'string' && { target: given.target_commitish }), ...(typeof given.name === 'string' && { name: given.name }), ...(typeof given.body === 'string' && { body: given.body }), isPreview, isLatest: given.make_latest === 'true', changedAt: now(),
    })
    if (one.isDraft && given.draft === false) {
      const no = publish(repo, one, token.person)
      if (no) { Object.assign(one, before); return no }
    } else {
      if (given.draft === true) one.isDraft = true
      inside.wrote(`${pathOf(repo)}@${one.tag}`, 'release', `changed ${Object.keys(given).join(', ')}${before.isDraft ? '' : ' of a published one'}`, token.person.login)
    }
    return { status: 200, body: body(repo, one) }
  }
  return { answer, publish, nameOf }
}
