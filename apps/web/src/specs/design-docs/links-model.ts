/**
 * SPC-09 in the web app, the parts without React or the editor: how a picked path becomes a relative link, what each
 * link status shows, which section of a feature design a link is in, and which low-level headings a design lacks.
 *
 * A link is a plain relative Markdown link, as it works in the repository and on GitHub: relative to the document's
 * own file there (`DocumentLinkList.filePath`, from the links route). Without that file (a project with no
 * repository), the link starts with `/`, which the service and GitHub read from the repository root.
 */
import { buildDesignTemplate } from '@nexgile/spec-model/flows'
import { isSafeHref, kindIsSource } from '@nexgile/spec-editor'
import type { DesignScopeName, DocumentLink, DocumentLinkCounts, DocumentLinkKind, DocumentLinkList, DocumentRelease } from '@nexgile/platform-client'
import type { DesignBlockErrorCode, DesignBlockKind, PartKind } from '@nexgile/spec-model/design-blocks'
import { hostNameKey } from '../../shell/git-host-name'
import type { SpecDocumentContext } from '../editor/registries'

/** An API contract (DSI-1) is source text: it holds no Markdown links to list or to insert (others can link to it). */
export const holdsLinks = (ctx: Pick<SpecDocumentContext, 'kind'>): boolean => !kindIsSource(ctx.kind)

/** Where the toolbar and a selection offer a link: in Editing only, since a suggestion holds words and a link in one is refused. */
export const canInsertLinks = (ctx: Pick<SpecDocumentContext, 'kind' | 'mode' | 'editor'>): boolean => holdsLinks(ctx) && ctx.mode === 'editing' && Boolean(ctx.editor?.isEditable)

/** The name of each design scope, and the line that explains it in the New design document dialog. */
export const SCOPE_KEYS: Record<DesignScopeName, string> = {
  overview: 'specs.designDocs.scope.overview',
  service: 'specs.designDocs.scope.service',
  module: 'specs.designDocs.scope.module',
  decision: 'specs.designDocs.scope.decision',
  category: 'specs.designDocs.scope.category',
  feature: 'specs.designDocs.scope.feature',
}
export const SCOPE_HINT_KEYS: Record<DesignScopeName, string> = {
  overview: 'specs.designDocs.new.scopeHint.overview',
  service: 'specs.designDocs.new.scopeHint.service',
  module: 'specs.designDocs.new.scopeHint.module',
  decision: 'specs.designDocs.new.scopeHint.decision',
  category: 'specs.designDocs.new.scopeHint.category',
  feature: 'specs.designDocs.new.scopeHint.feature',
}
/** What the Design page says of a document's links: how many of its code links were found, and how many lead nowhere here. */
export function linkCounts(t: (key: string, values?: Record<string, unknown>) => string, c: DocumentLinkCounts): string {
  const found = t('specs.designDocs.page.counts', { ok: c.ok, missing: c.missing, unchecked: c.unchecked, documents: c.document })
  return c.outsideRepo > 0 ? `${found} ${t('specs.designDocs.page.countsOutside', { count: c.outsideRepo })}` : found
}
/** DOC-3: the badge of a component or model block (cards, the component page, the Design page, mention chips). */
export const BLOCK_KIND_KEYS: Record<DesignBlockKind, string> = {
  component: 'specs.designDocs.blocks.kind.component',
  model: 'specs.designDocs.blocks.kind.model',
  integration: 'specs.designDocs.blocks.kind.integration',
}
/** DOC-3: the sentence of each error a design block can have (`blockErrorText`). */
export const BLOCK_ERROR_KEYS: Record<DesignBlockErrorCode, string> = {
  yaml: 'specs.designDocs.blocks.error.yaml',
  empty: 'specs.designDocs.blocks.error.empty',
  notMapping: 'specs.designDocs.blocks.error.notMapping',
  nameMissing: 'specs.designDocs.blocks.error.nameMissing',
  nameRule: 'specs.designDocs.blocks.error.nameRule',
  unknownField: 'specs.designDocs.blocks.error.unknownField',
  notText: 'specs.designDocs.blocks.error.notText',
  notList: 'specs.designDocs.blocks.error.notList',
  tooLong: 'specs.designDocs.blocks.error.tooLong',
  tooMany: 'specs.designDocs.blocks.error.tooMany',
  fieldIncomplete: 'specs.designDocs.blocks.error.fieldIncomplete',
  fieldNotMapping: 'specs.designDocs.blocks.error.fieldNotMapping',
  fieldTwice: 'specs.designDocs.blocks.error.fieldTwice',
  partKind: 'specs.designDocs.blocks.error.partKind',
  alias: 'specs.designDocs.blocks.error.alias',
  tooLarge: 'specs.designDocs.blocks.error.tooLarge',
  findingNotMapping: 'specs.designDocs.blocks.error.findingNotMapping',
  findingIncomplete: 'specs.designDocs.blocks.error.findingIncomplete',
  findingDate: 'specs.designDocs.blocks.error.findingDate',
  contactPrivate: 'specs.designDocs.blocks.error.contactPrivate',
  secret: 'specs.designDocs.blocks.error.secret',
}

/** MAP-1: what a component is as a part of the system (its card, the component page, the map). */
export const PART_KIND_KEYS: Record<PartKind, string> = {
  person: 'specs.designDocs.blocks.partKind.person',
  application: 'specs.designDocs.blocks.partKind.application',
  service: 'specs.designDocs.blocks.partKind.service',
  job: 'specs.designDocs.blocks.partKind.job',
  store: 'specs.designDocs.blocks.partKind.store',
  outside: 'specs.designDocs.blocks.partKind.outside',
  piece: 'specs.designDocs.blocks.partKind.piece',
}
/** What a component's block says of its place on the map: what people call it, its kind, and the part it is in. */
export function componentPlaceRows(block: { title?: string; part?: PartKind; partOf?: string }, t: (key: string) => string): { labelKey: string; value: string }[] {
  return [
    { labelKey: 'specs.designDocs.blocks.title', value: block.title ?? '' },
    { labelKey: 'specs.designDocs.blocks.partKind.label', value: block.part ? t(PART_KIND_KEYS[block.part]) : '' },
    { labelKey: 'specs.designDocs.blocks.partOf', value: block.partOf ?? '' },
  ].filter(row => row.value !== '')
}

/** What the Links tab says for a link that is not to code (a code link shows its status). */
export const LINK_KIND_KEYS: Record<Exclude<DocumentLinkKind, 'code'>, string> = {
  document: 'specs.designDocs.kind.document',
  external: 'specs.designDocs.kind.external',
}

/** The characters a Markdown link's address cannot hold as they are; the service decodes them (`decodeURIComponent`). */
const UNSAFE_IN_ADDRESS = /[%\s()<>#?[\]\\]/g

/** `encodeURIComponent` leaves `(` and `)` as they are, and a `)` would end the Markdown address: every one is encoded. */
function encodeSegment(segment: string): string {
  return segment.replace(UNSAFE_IN_ADDRESS, c => (c.charCodeAt(0) < 0x80 ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(c)))
}

/**
 * The address of `target` (a repository path, file or folder) written in the file `from`: `../../src/a.ts` from
 * `.nexgile/steering/design-x.md`; `/src/a.ts` without a file.
 */
export function relativeLink(from: string | null, target: string): string {
  const to = target.split('/').filter(Boolean)
  if (!from) return `/${to.map(encodeSegment).join('/')}`
  const dir = from.split('/').filter(Boolean).slice(0, -1)
  let common = 0
  while (common < dir.length && common < to.length && dir[common] === to[common]) common++
  const up = dir.length - common
  const rest = to.slice(common).map(encodeSegment)
  const parts = [...Array<string>(up).fill('..'), ...rest]
  return parts.length ? parts.join('/') : '.'
}

/** The text a picked path is inserted with: its file or folder name. */
export function linkText(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts.at(-1) ?? path
}

/** Markdown for a link to `target` from `from` (the text's `[`, `]` and `\` escaped). */
export function linkMarkdown(from: string | null, target: string, text = linkText(target)): string {
  return `[${text.replace(/[[\]\\]/g, c => `\\${c}`)}](${relativeLink(from, target)})`
}

/** An address the app opens as a link; any other (`javascript:`, `data:`, …) is shown as text only. */
export function opensAsLink(href: string): boolean {
  return isSafeHref(href)
}

/** The first 7 characters of a commit, as GitHub shows it. */
export function shortSha(sha: string | null): string {
  return sha ? sha.slice(0, 7) : ''
}

/**
 * What a link shows next to it in the editor: `ok` a file mark; `missing` "New file" inside a feature design's
 * "Modules and Files" section (a file the design adds), else "Not on main at <commit>" ("Not in <release> at <commit>" in
 * a document about a release), and for a link to lines "File or lines not on main", as the file can be there and shorter; "Not connected to this project" for a link into a repository the project does not connect;
 * "Release not found" while the release's code is gone; nothing for the rest.
 */
export type LinkBadge = { kind: 'ok' } | { kind: 'newFile' } | { kind: 'notConnected' } | { kind: 'releaseNotFound' } | { kind: 'notOnMain'; sha: string; lines?: true } | null

/** RPO-10: which code a document's links are checked against, and where the release's code is gone. */
export interface LinkCode {
  /** The release the document is about; null for one about the project as it is today. */
  release: DocumentRelease | null
  /** The repositories (the document's own as null and, for a link that names it, by its id) in which the release's branch, tag or commit is gone, or all of them. */
  gone: ReadonlySet<string | null> | 'all'
}

export const CODE_OF_TODAY: LinkCode = Object.freeze({ release: null, gone: new Set<string | null>() })

export function linkCodeOf(list: Pick<DocumentLinkList, 'release' | 'check'>): LinkCode {
  if (!list.release) return CODE_OF_TODAY
  if (list.release.deleted) return { release: list.release, gone: 'all' }
  const gone = new Set<string | null>()
  if (list.check.error === 'release_not_found') for (const own of [null, list.check.repositoryId]) gone.add(own)
  for (const other of list.check.others ?? []) if (other.error === 'release_not_found') gone.add(other.repositoryId)
  return { release: list.release, gone }
}

/**
 * Whether **Check again** is there: the document links to code that can be looked at now. Not for somebody who is shown less than
 * a member of the project (`seesLess`): they read what the checks found, and the code is not theirs to ask about.
 */
export function offersCheck(list: Pick<DocumentLinkList, 'items' | 'release' | 'check'>, part = false): boolean {
  return !part && !list.check.paused && !list.release?.deleted && list.items.some(l => l.kind === 'code')
}

/** The code this link was checked against is not there any more: what was found last is no answer. */
export function releaseGone(link: Pick<DocumentLink, 'repository'>, code: LinkCode): boolean {
  return code.gone === 'all' || code.gone.has(link.repository?.id ?? null)
}

/** RPO-1: a link that names a repository the project does not connect: nothing checks it, and it says so. */
export function notConnected(link: Pick<DocumentLink, 'repository' | 'status'>): boolean {
  return link.repository !== undefined && link.repository.id === null && link.status === 'unchecked'
}

/** The words of a missing link: a link to lines may miss the lines alone. */
export function missingText(t: (key: string, values?: Record<string, unknown>) => string, sha: string, lines: boolean, code: LinkCode): string {
  if (code.release) return t(lines ? 'specs.designDocs.status.linesNotInRelease' : 'specs.designDocs.status.notInRelease', { release: code.release.name, sha })
  return t(lines ? 'specs.designDocs.status.linesNotOnMain' : 'specs.designDocs.status.notOnMain', { sha })
}

export function linkBadge(link: Pick<DocumentLink, 'kind' | 'status' | 'checkedCommitSha' | 'repository'> & Partial<Pick<DocumentLink, 'lineFrom'>>, inModulesAndFiles: boolean, code: LinkCode = CODE_OF_TODAY): LinkBadge {
  if (link.kind !== 'code') return null
  if (notConnected(link)) return { kind: 'notConnected' }
  if (link.status !== 'outside_repo' && releaseGone(link, code)) return { kind: 'releaseNotFound' }
  if (link.status === 'ok') return { kind: 'ok' }
  if (link.status !== 'missing') return null
  return inModulesAndFiles ? { kind: 'newFile' } : { kind: 'notOnMain', sha: shortSha(link.checkedCommitSha), ...(link.lineFrom ? { lines: true as const } : {}) }
}

/** The heading of the low-level design that lists the files a design adds or changes. */
export const MODULES_AND_FILES = 'Modules and Files'

/** The `##` headings of a design template, in order. */
export function templateHeadings(level: 'high-level' | 'low-level'): string[] {
  return buildDesignTemplate('x', level)
    .split('\n')
    .filter(line => line.startsWith('## '))
    .map(line => line.slice(3).trim())
}

const norm = (s: string) => s.trim().toLowerCase()

/** The low-level headings `present` (a design's heading texts) does not have, in the template's order. */
export function missingLowLevelHeadings(present: readonly string[]): string[] {
  const have = new Set(present.map(norm))
  return templateHeadings('low-level').filter(h => !have.has(norm(h)))
}

/** Which level a design is written at: low-level once it has every low-level heading the high-level one lacks. */
export function designLevelOf(present: readonly string[]): 'high-level' | 'low-level' {
  const have = new Set(present.map(norm))
  const high = new Set(templateHeadings('high-level').map(norm))
  const lowOnly = templateHeadings('low-level').filter(h => !high.has(norm(h)))
  return lowOnly.every(h => have.has(norm(h))) ? 'low-level' : 'high-level'
}

/** A check's result, of the document's own repository or (RPO-1) of another one its links name. */
export type CheckResult = Pick<DocumentLinkList['check'], 'checkedAt' | 'commitSha' | 'error' | 'provider'>

/**
 * The check's state as one sentence key of `specs.designDocs.check.*` and its values, for the Links tab. `hostKey` is the
 * key of the Git host's name (RPO-2.1), for the sentences that say `{{host}}`. `release`: the one the document is about.
 */
export function checkSentence(check: CheckResult & { paused?: boolean }, release: DocumentRelease | null = null): { key: string; values?: Record<string, string>; hostKey?: string } {
  const hostKey = hostNameKey(check.provider)
  if (check.paused) return { key: 'specs.designDocs.check.paused' }
  if (release?.deleted) return { key: 'specs.designDocs.check.releaseDeleted', values: { release: release.name } }
  switch (check.error) {
    case 'installation_suspended':
      return { key: 'specs.designDocs.check.suspended' }
    case 'installation_removed':
      return { key: 'specs.designDocs.check.removed' }
    case 'repository_removed':
      return { key: 'specs.designDocs.check.repositoryRemoved' }
    case 'no_repository':
      return { key: 'specs.designDocs.check.noRepository' }
    case 'rate_limited':
    case 'github_unavailable':
    case 'host_unavailable':
      return { key: 'specs.designDocs.check.failed', hostKey }
    case 'access_refused':
      return { key: 'specs.designDocs.check.accessRefused', hostKey }
    case 'missing_scope':
      return { key: 'specs.designDocs.check.missingScope' }
    case 'reading_files':
      return { key: 'specs.designDocs.check.readingFiles', hostKey }
    case 'not_supported':
      return { key: 'specs.designDocs.check.notSupported' }
    case 'release_not_found':
      return { key: 'specs.designDocs.check.releaseNotFound' }
    case 'release_without_code':
      return { key: 'specs.designDocs.check.releaseWithoutCode' }
    default:
      if (!check.checkedAt) return { key: 'specs.designDocs.check.never' }
      if (release && check.commitSha) return { key: 'specs.designDocs.check.checkedRelease', values: { release: release.name, sha: shortSha(check.commitSha) } }
      // RPO-1: no link points into the document's own repository, so no commit of it was read
      return check.commitSha ? { key: 'specs.designDocs.check.checked', values: { sha: shortSha(check.commitSha) } } : { key: 'specs.designDocs.check.checkedOthers' }
  }
}
