/**
 * The `.nexgile-artifact` file (ART-41, #274): one artifact sent as a copy, opened by someone else
 * and listed under **Shared with you**.
 *
 * A zip of:
 * - `manifest.json`: the format and its version, when it was sent, the sender's name when they
 *   chose to include it, and the kit files the content names (every app has the same kit);
 * - `artifact.json`: the record as the receiver needs it: type, name, description, icon, language,
 *   its share id (the same on every copy sent of this artifact, so a newer copy adds a version),
 *   the version sent, the capabilities the page declares and, when chosen, the comments. Never the
 *   provenance (session ids), the owner, the person's capability grants, references, data-store
 *   credentials or the rows a page keeps (ART-46: they can be private; `rowsLeftOut` counts them, so
 *   the receiver is told, #550);
 * - `content`: the version's content;
 * - `built.html`: an app's built page of that version (ART-74, #316), with `manifest.json`'s
 *   `appKit` naming the kit's app libraries it was built against, so the receiver can tell whether
 *   its own kit is newer and the app should be built again;
 * - `data/snapshot.json`: a data artifact's series, when it has any.
 *
 * Reading refuses anything else: a file over the size limit, a zip that is not one of these, an
 * entry whose name could leave the folder (`../`, an absolute path, a drive letter, a backslash:
 * zip-slip), more entries or more unpacked bytes than a bundle can hold, or a record that does not
 * read. Pure and browser-safe (fflate): the server builds and reads; the tests read what it wrote.
 */

import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped } from 'fflate'
import { ARTIFACT_CAPABILITIES, ARTIFACT_LIMITS, isArtifactType, type ArtifactCapability, type ArtifactType } from '@nexgile/core/types'

/** The file's extension, without the dot. */
export const ARTIFACT_BUNDLE_EXTENSION = 'nexgile-artifact'

/** What `manifest.json` names as its format, and the version this app writes and reads. */
export const ARTIFACT_BUNDLE_FORMAT = 'nexgile-artifact'
export const ARTIFACT_BUNDLE_FORMAT_VERSION = 1

export const ARTIFACT_BUNDLE_LIMITS = {
  /** The file itself. */
  maxFileBytes: 16 * 1024 * 1024,
  /** Entries in the zip. */
  maxEntries: 16,
  /** Every entry unpacked, together (a version is at most 5 MB; the snapshot and record are small). */
  maxUnpackedBytes: 24 * 1024 * 1024,
} as const

const ENTRY = {
  manifest: 'manifest.json',
  record: 'artifact.json',
  content: 'content',
  snapshot: 'data/snapshot.json',
  built: 'built.html',
} as const

const KNOWN_ENTRIES = new Set<string>(Object.values(ENTRY))

/** A comment as it travels: what it says and where it points, nothing about who it went to. */
export interface ArtifactBundleComment {
  id: string
  createdAt: string
  text: string
  target: unknown
  at?: unknown
}

/** `artifact.json`. */
export interface ArtifactBundleRecord {
  /** The same on every copy of this artifact the sender sends. */
  shareId: string
  type: ArtifactType
  name: string
  description: string
  icon: string
  language?: string
  createdAt: string
  updatedAt: string
  /** The version sent: its number on the sender's side, and when it was written. */
  version: { n: number; createdAt: string }
  /** The capabilities the page declares in its record (ART-45); the receiver is asked again. */
  capabilities?: ArtifactCapability[]
  /** Only when the sender chose to send them. */
  comments?: ArtifactBundleComment[]
  /** #550: how many rows the page keeps that stayed with the sender (never their contents). */
  rowsLeftOut?: number
}

/** `manifest.json`. */
export interface ArtifactBundleManifest {
  format: typeof ARTIFACT_BUNDLE_FORMAT
  formatVersion: number
  sentAt: string
  /** The sender's name, only when they chose to include it. */
  from?: string
  /** Kit files the content names (`kit:chart.js`): the receiving app serves its own copy. */
  kit: string[]
  /**
   * An app's bundle (ART-74): the version of each of the kit's app libraries (`app/react.mjs` →
   * `18.3.1`) its `built.html` was built against.
   */
  appKit?: Record<string, string>
}

/** A bundle read back. */
export interface ArtifactBundle {
  manifest: ArtifactBundleManifest
  record: ArtifactBundleRecord
  content: string
  /** A data artifact's `data/snapshot.json`, parsed. */
  snapshot?: unknown
  /** An app's built page of the version sent (ART-74). */
  builtPage?: string
}

export type ArtifactBundleErrorCode = 'too_large' | 'not_a_bundle' | 'unsafe_path' | 'malformed' | 'unsupported'

export class ArtifactBundleError extends Error {
  constructor(
    readonly code: ArtifactBundleErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ArtifactBundleError'
  }
}

/** The kit files `content` names (`kit:chart.js`, `kit:fonts/fraunces.css`), each once, sorted. */
export function artifactKitReferences(content: string): string[] {
  const found = new Set<string>()
  for (const match of content.matchAll(/kit:([A-Za-z0-9._/-]+)/g)) {
    const file = match[1]!.replace(/[.)]+$/, '')
    if (file && !file.split('/').includes('..')) found.add(file)
  }
  return [...found].sort()
}

/** Whether a zip entry's name stays inside the folder it is unpacked into. */
export function isSafeBundleEntryName(name: string): boolean {
  if (!name || name.length > 200) return false
  if (name.includes('\\') || name.includes('\0')) return false
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false
  return !name.split('/').some((part) => part === '..' || part === '.')
}

/** `<name>.nexgile-artifact`, without characters a file name cannot hold. */
export function artifactBundleFileName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Artifact'
  return `${clean}.${ARTIFACT_BUNDLE_EXTENSION}`
}

export interface BuildArtifactBundleInput {
  record: ArtifactBundleRecord
  content: string
  sentAt: string
  from?: string
  snapshot?: unknown
  /** An app's built page and the kit's app libraries it was built against (ART-74). */
  built?: { html: string; appKit: Record<string, string> }
}

/** The zip's bytes. */
export function buildArtifactBundle(input: BuildArtifactBundleInput): Uint8Array {
  const manifest: ArtifactBundleManifest = {
    format: ARTIFACT_BUNDLE_FORMAT,
    formatVersion: ARTIFACT_BUNDLE_FORMAT_VERSION,
    sentAt: input.sentAt,
    ...(input.from?.trim() ? { from: input.from.trim() } : {}),
    kit: artifactKitReferences(input.built ? `${input.content}\n${input.built.html}` : input.content),
    ...(input.built ? { appKit: input.built.appKit } : {}),
  }
  const files: Record<string, Uint8Array> = {
    [ENTRY.manifest]: strToU8(JSON.stringify(manifest, null, 2)),
    [ENTRY.record]: strToU8(JSON.stringify(input.record, null, 2)),
    [ENTRY.content]: strToU8(input.content),
  }
  if (input.snapshot !== undefined) files[ENTRY.snapshot] = strToU8(JSON.stringify(input.snapshot))
  if (input.built) files[ENTRY.built] = strToU8(input.built.html)
  return zipSync(files, { level: 6 })
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown, max = 2000): value is string => typeof value === 'string' && value.length <= max

function parseJson(bytes: Uint8Array, what: string): unknown {
  try {
    return JSON.parse(strFromU8(bytes)) as unknown
  } catch {
    throw new ArtifactBundleError('malformed', `The file's ${what} cannot be read.`)
  }
}

function readManifest(value: unknown): ArtifactBundleManifest {
  if (!isObject(value) || value.format !== ARTIFACT_BUNDLE_FORMAT) {
    throw new ArtifactBundleError('not_a_bundle', 'This is not a shared artifact file.')
  }
  if (typeof value.formatVersion !== 'number' || value.formatVersion > ARTIFACT_BUNDLE_FORMAT_VERSION || value.formatVersion < 1) {
    throw new ArtifactBundleError('unsupported', 'This shared artifact was made by a newer version of the app. Update the app, then open it again.')
  }
  if (!isText(value.sentAt, 64)) throw new ArtifactBundleError('malformed', 'The file does not say when it was sent.')
  const kit = Array.isArray(value.kit) ? value.kit.filter((file): file is string => isText(file, 200)) : []
  const appKit = readAppKit(value.appKit)
  return {
    format: ARTIFACT_BUNDLE_FORMAT,
    formatVersion: value.formatVersion,
    sentAt: value.sentAt,
    ...(isText(value.from, 200) && value.from.trim() ? { from: value.from.trim() } : {}),
    kit,
    ...(appKit ? { appKit } : {}),
  }
}

/** `appKit`: at most 32 kit paths, each with a version of digits and dots; anything else is left out. */
function readAppKit(value: unknown): Record<string, string> | undefined {
  if (!isObject(value)) return undefined
  const kit: Record<string, string> = {}
  for (const [file, version] of Object.entries(value).slice(0, 32)) {
    if (isText(file, 200) && /^[A-Za-z0-9._/-]+$/.test(file) && !file.split('/').some((part) => part === '..' || part === '.' || part === '') && typeof version === 'string' && /^\d+(\.\d+){0,3}$/.test(version)) kit[file] = version
  }
  return Object.keys(kit).length > 0 ? kit : undefined
}

/** `1.10.0` against `1.9.2`: negative when `a` is older, 0 when equal, positive when newer. */
function compareKitVersions(a: string, b: string): number {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * Whether the kit here is newer than the one a shared app was built against (ART-74): at least one
 * of its app libraries is a later version, and none an earlier one. A library only one side has
 * counts as newer here when this side has it. Equal, older or mixed kits keep the shipped build.
 */
export function isNewerAppKit(here: Readonly<Record<string, string>>, built: Readonly<Record<string, string>> | undefined): boolean {
  if (!built) return false
  let newer = false
  for (const file of new Set([...Object.keys(here), ...Object.keys(built)])) {
    const mine = here[file]
    const theirs = built[file]
    if (mine === undefined) return false
    if (theirs === undefined) {
      newer = true
      continue
    }
    const diff = compareKitVersions(mine, theirs)
    if (diff < 0) return false
    if (diff > 0) newer = true
  }
  return newer
}

function readComments(value: unknown): ArtifactBundleComment[] | undefined {
  if (!Array.isArray(value)) return undefined
  const comments: ArtifactBundleComment[] = []
  for (const entry of value.slice(0, 500)) {
    if (!isObject(entry) || !isText(entry.id, 100) || !entry.id || !isText(entry.createdAt, 64) || !isText(entry.text, 10_000) || !entry.text) continue
    comments.push({ id: entry.id, createdAt: entry.createdAt, text: entry.text, target: entry.target, ...(entry.at !== undefined ? { at: entry.at } : {}) })
  }
  return comments
}

function readRecord(value: unknown): ArtifactBundleRecord {
  if (!isObject(value)) throw new ArtifactBundleError('malformed', "The file's artifact record cannot be read.")
  const { shareId, type, name, description, icon, language, createdAt, updatedAt, version } = value
  const problem = (field: string) => new ArtifactBundleError('malformed', `The file's artifact record has no usable ${field}.`)
  if (!isText(shareId, 100) || !/^[A-Za-z0-9-]{8,100}$/.test(shareId)) throw problem('share id')
  if (!isArtifactType(type)) throw problem('type')
  if (!isText(name, 200) || !name.trim()) throw problem('name')
  if (!isText(description, 2000)) throw problem('description')
  if (!isText(icon, 100) || !icon.trim()) throw problem('icon')
  if (language !== undefined && !isText(language, 50)) throw problem('language')
  if (!isText(createdAt, 64) || !isText(updatedAt, 64)) throw problem('dates')
  if (!isObject(version) || typeof version.n !== 'number' || !Number.isInteger(version.n) || version.n < 1 || !isText(version.createdAt, 64)) throw problem('version')
  const capabilities = Array.isArray(value.capabilities)
    ? value.capabilities.filter((c): c is ArtifactCapability => (ARTIFACT_CAPABILITIES as readonly unknown[]).includes(c))
    : []
  const comments = readComments(value.comments)
  const rowsLeftOut = typeof value.rowsLeftOut === 'number' && Number.isSafeInteger(value.rowsLeftOut) && value.rowsLeftOut > 0 ? value.rowsLeftOut : undefined
  return {
    shareId,
    type,
    name: name.trim(),
    description,
    icon: icon.trim(),
    ...(typeof language === 'string' && language ? { language } : {}),
    createdAt,
    updatedAt,
    version: { n: version.n, createdAt: version.createdAt },
    ...(capabilities.length > 0 ? { capabilities } : {}),
    ...(comments && comments.length > 0 ? { comments } : {}),
    ...(rowsLeftOut !== undefined ? { rowsLeftOut } : {}),
  }
}

/** Reads and checks a bundle. Throws `ArtifactBundleError` with words the person can act on. */
export function readArtifactBundle(bytes: Uint8Array): ArtifactBundle {
  if (bytes.byteLength > ARTIFACT_BUNDLE_LIMITS.maxFileBytes) {
    throw new ArtifactBundleError('too_large', `This shared artifact is too large to open (${Math.ceil(bytes.byteLength / 1024 / 1024)} MB; the limit is ${ARTIFACT_BUNDLE_LIMITS.maxFileBytes / 1024 / 1024} MB).`)
  }
  // A zip starts with a local file header (PK\x03\x04)
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new ArtifactBundleError('not_a_bundle', 'This is not a shared artifact file.')
  }
  let entries = 0
  let unpacked = 0
  let unsafe: string | null = null
  let files: Unzipped
  try {
    files = unzipSync(bytes, {
      // Every entry is looked at before anything is unpacked
      filter: (file) => {
        entries++
        unpacked += file.originalSize
        if (!isSafeBundleEntryName(file.name)) unsafe ??= file.name
        return unsafe === null && entries <= ARTIFACT_BUNDLE_LIMITS.maxEntries && unpacked <= ARTIFACT_BUNDLE_LIMITS.maxUnpackedBytes && KNOWN_ENTRIES.has(file.name)
      },
    })
  } catch {
    throw new ArtifactBundleError('not_a_bundle', 'This shared artifact file is damaged and cannot be opened.')
  }
  if (unsafe !== null) throw new ArtifactBundleError('unsafe_path', `This shared artifact file is refused: it holds a file named "${unsafe}" that would be written outside its folder.`)
  if (entries > ARTIFACT_BUNDLE_LIMITS.maxEntries) throw new ArtifactBundleError('malformed', 'This shared artifact file holds more files than a shared artifact has.')
  if (unpacked > ARTIFACT_BUNDLE_LIMITS.maxUnpackedBytes) throw new ArtifactBundleError('too_large', 'This shared artifact file unpacks to more than a shared artifact can hold.')
  const actual = Object.values(files).reduce((sum, file) => sum + file.byteLength, 0)
  if (actual > ARTIFACT_BUNDLE_LIMITS.maxUnpackedBytes) throw new ArtifactBundleError('too_large', 'This shared artifact file unpacks to more than a shared artifact can hold.')

  const manifestBytes = files[ENTRY.manifest]
  const recordBytes = files[ENTRY.record]
  const contentBytes = files[ENTRY.content]
  if (!manifestBytes) throw new ArtifactBundleError('not_a_bundle', 'This is not a shared artifact file.')
  const manifest = readManifest(parseJson(manifestBytes, 'manifest'))
  if (!recordBytes || !contentBytes) throw new ArtifactBundleError('malformed', 'This shared artifact file is missing its artifact or its content.')
  const record = readRecord(parseJson(recordBytes, 'artifact record'))
  if (contentBytes.byteLength > ARTIFACT_LIMITS.maxVersionBytes) {
    throw new ArtifactBundleError('too_large', `This shared artifact's content is over ${ARTIFACT_LIMITS.maxVersionBytes / 1024 / 1024} MB.`)
  }
  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(contentBytes)
  } catch {
    throw new ArtifactBundleError('malformed', "This shared artifact's content is not text.")
  }
  const snapshotBytes = files[ENTRY.snapshot]
  const snapshot = snapshotBytes ? parseJson(snapshotBytes, 'data') : undefined
  // ART-74: an app's built page travels beside its TSX; any other type's is ignored
  const builtBytes = record.type === 'app' ? files[ENTRY.built] : undefined
  let builtPage: string | undefined
  if (builtBytes) {
    if (builtBytes.byteLength > ARTIFACT_LIMITS.maxVersionBytes) {
      throw new ArtifactBundleError('too_large', `This shared app's built page is over ${ARTIFACT_LIMITS.maxVersionBytes / 1024 / 1024} MB.`)
    }
    try {
      builtPage = new TextDecoder('utf-8', { fatal: true }).decode(builtBytes)
    } catch {
      throw new ArtifactBundleError('malformed', "This shared app's built page is not text.")
    }
  }
  return { manifest, record, content, ...(snapshot !== undefined ? { snapshot } : {}), ...(builtPage !== undefined ? { builtPage } : {}) }
}

/**
 * The types Publish to Claude offers (ART-41): each is drawn to one standalone HTML page first
 * (an html artifact's offline page, an app's built page as its HTML export writes it (ART-74), a
 * doc's document, a drawing, a deck's slides as pictures, a dashboard's tiles). The rest (code,
 * design, sheet, whiteboard) are not offered.
 */
export const ARTIFACT_CLAUDE_PUBLISH_TYPES = ['html', 'app', 'doc', 'svg', 'mermaid', 'slides', 'data'] as const satisfies readonly ArtifactType[]

export function isClaudePublishableType(type: string): boolean {
  return (ARTIFACT_CLAUDE_PUBLISH_TYPES as readonly string[]).includes(type)
}
