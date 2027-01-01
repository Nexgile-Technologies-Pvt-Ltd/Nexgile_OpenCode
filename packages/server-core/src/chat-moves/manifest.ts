/** What stands at the end of a chat that moved, checked: it came over a network, and somebody could have written it by hand. */
import { parsePermissionMode } from '@nexgile/shared/agent/mode-types'
import { CHAT_MOVE_MAX_FILES, CHAT_MOVE_VERSION, type ChatMovePack } from '@nexgile/shared/chat-moves/types'
import { z } from 'zod'
import { PackFileError, type PackReader } from './pack-file'

export class NewerMoveError extends Error {
  constructor() {
    super('This chat comes from a newer version of the app.')
    this.name = 'NewerMoveError'
  }
}

const text = z.string().max(20_000)
const path = z.string().min(1).max(8_000)
const entry = z.string().min(1).max(300)
const sha = z.string().regex(/^[0-9a-f]{40,64}$/)
const count = z.number().int().nonnegative()
const names = z.array(text).max(200_000)

const git = z.object({
  objectFormat: z.enum(['sha1', 'sha256']),
  remotes: z.array(z.object({ name: text, url: text })).max(100),
  head: sha.nullable(),
  branch: text.nullable(),
  upstream: z.object({ remote: text, branch: text, tip: sha.nullable() }).nullable(),
  bases: z.array(sha).max(1_000),
  shallow: z.array(sha).max(100_000),
  objects: entry.optional(),
  underWay: z.partialRecord(z.enum(['MERGE_HEAD', 'MERGE_MSG', 'MERGE_MODE', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'SQUASH_MSG']), z.string().max(1_000_000)),
  index: z.array(z.object({ path, mode: z.string(), sha: sha.nullable(), stage: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]) })).max(200_000),
  intentToAdd: z.array(path).max(CHAT_MOVE_MAX_FILES),
  largeFiles: z.array(z.object({ oid: z.string().regex(/^[0-9a-f]{64}$/), size: count, entry, path: path.optional(), copies: z.array(path).max(CHAT_MOVE_MAX_FILES).optional() })).max(CHAT_MOVE_MAX_FILES),
  status: names.nullable(),
  commitsStayed: count.optional(),
})

export const packedFolder = z.object({
  name: text, from: text, alias: text.optional(), at: path.optional(), inside: count.optional(), git: git.nullable(),
  files: z.array(z.object({ path, kind: z.enum(['file', 'link', 'gone']), executable: z.boolean().optional(), entry: entry.optional() })).max(CHAT_MOVE_MAX_FILES + 1),
  left: names, ignored: names, ignoredCount: count,
})

const place = z.object({ folder: count, path: z.string().max(8_000) })
const schema = z.object({
  version: z.literal(CHAT_MOVE_VERSION),
  id: z.string().min(1).max(100),
  from: z.object({ side: z.enum(['computer', 'cloud']), system: z.enum(['win32', 'darwin', 'linux']), home: text.optional() }),
  chat: z.object({
    id: text, name: text, folder: text, messages: count, lastMessageId: text.nullable(),
    files: z.array(z.object({ path, entry, isText: z.literal(true).optional(), isOwnAnswer: z.literal(true).optional() })).max(CHAT_MOVE_MAX_FILES),
    left: names, hasEngineRecord: z.boolean(),
    moves: z.array(z.object({ id: z.string().min(1).max(100), lastMessageId: text.nullable() })).max(10_000).optional(),
    settings: z.object({
      codingMode: z.boolean().optional(), modeSlug: text.optional(), permissionModeAtMost: z.string().transform(mode => parsePermissionMode(mode) ?? undefined).optional(),
      supervised: z.boolean().optional(), memoryEnabled: z.boolean().optional(), costLimitUsd: z.number().positive().max(1_000_000).optional(),
      sources: z.array(z.object({ slug: text, name: text })).max(1_000),
    }),
  }),
  folders: z.array(packedFolder).max(100),
  works: place.nullable(),
  alsoWorks: z.array(place).max(100),
  stays: z.array(z.object({ folder: text, why: z.enum(['home', 'root', 'missing', 'too_large', 'too_many_files']) })).max(100),
  lacks: z.object({ sources: z.array(z.object({ slug: text, name: text, why: z.enum(['local', 'unknown']) })).max(1_000), browser: z.boolean(), computer: z.boolean() }),
})

export function readManifest(reader: PackReader): ChatMovePack {
  const version = (reader.manifest as { version?: unknown } | null)?.version
  if (typeof version === 'number' && version > CHAT_MOVE_VERSION) throw new NewerMoveError()
  const parsed = schema.safeParse(reader.manifest)
  if (!parsed.success) throw new PackFileError('The file is damaged.')
  const pack = parsed.data as ChatMovePack
  pack.folders.forEach((one, i) => {
    // A submodule lies in a folder that stands before it, and the first level names none
    if ((one.at === undefined) !== (one.inside === undefined) || (one.inside !== undefined && one.inside >= i)) throw new PackFileError('The file is damaged.')
  })
  for (const { folder: n } of [...(pack.works ? [pack.works] : []), ...pack.alsoWorks]) if (n >= pack.folders.length) throw new PackFileError('The file is damaged.')
  return pack
}
