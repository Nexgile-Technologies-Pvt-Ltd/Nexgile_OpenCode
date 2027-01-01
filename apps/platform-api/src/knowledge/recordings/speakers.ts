/**
 * Who speaks in the transcript of a recorded meeting (DRD-14): the speech models tell voices apart, and a person who was
 * there says whose they are. The names make a new version of the text, so that the search, the agents and everybody who
 * quotes it read them; the version before stays among the earlier ones, and a recording that is kept goes along.
 */
import { createHash } from 'node:crypto'
import type { Db, FileReader, OrgTx } from '@nexgile/db'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { KNOWLEDGE_SPEAKER_NAME_MAX_CHARS, KNOWLEDGE_SPEAKERS_MAX, type KnowledgeSpeakers, type KnowledgeSpeakersBody } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { speakerName, speakersIn, withSpeakerNames } from '@nexgile/file-readers/transcript-text'
import { checkLimits, fileJson, insertVersion, lockKnowledgeOf, nextVersion, recordAdded, requireFile, usageOf, versionObject, type FileRow, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { hideInText } from '../hide-secrets.ts'
import { readAll } from '../ingest.ts'
import { ownerRefOf } from '../object-ref.ts'
import { enforceText } from '../personal-data/texts.ts'
import { enqueueIngest } from '../queue.ts'
import { recordRecording } from './events.ts'
import { moveRecording, recordingOf } from './store.ts'

const EXAMPLE_CHARS = 160
/** A transcript of the longest recording is a fraction of this (bytes). */
const TRANSCRIPT_MAX_BYTES = 16 * 1024 * 1024

export type SpeakerObjects = Pick<ObjectsService, 'read' | 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>

const changed = () => new ApiError('conflict', 'The file changed meanwhile: read its speakers again.', { details: { reason: 'changed' } })

/** The file while its current version is the transcript of a recording (404), is `version` where one is named, and may be read (409). */
async function transcriptOf(tx: OrgTx, fileId: string, opts: { lock?: boolean; version?: number } = {}): Promise<{ file: FileRow; objectId: string }> {
  let file = await requireFile(tx, fileId, opts)
  let recording = await recordingOf(tx, { fileId, version: file.currentVersion })
  if (!recording) {
    // somebody named the speakers in this very moment: between the two reads, the recording went to the version that this made
    const read = file.currentVersion
    file = await requireFile(tx, fileId)
    if (file.currentVersion !== read) recording = await recordingOf(tx, { fileId, version: file.currentVersion })
  }
  if (!recording?.finishedAt) throw new ApiError('not_found')
  if (opts.version !== undefined && file.currentVersion !== opts.version) throw changed()
  return { file, objectId: (await versionObject(tx, fileId, file.currentVersion)).objectId }
}

const textOf = async (objects: SpeakerObjects, orgId: string, objectId: string) => new TextDecoder().decode(await readAll(await objects.read(orgId, objectId), TRANSCRIPT_MAX_BYTES))

/** The beginning of what somebody says, up to the end of a word where the words have spaces. */
export function firstWords(text: string): string {
  const chars = Array.from(text)
  if (chars.length <= EXAMPLE_CHARS) return text
  const cut = chars.slice(0, EXAMPLE_CHARS - 1).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > cut.length / 2 ? cut.slice(0, space) : cut).replace(/(?<![\s.,;:])[\s.,;:]+$/, '')}…`
}

/** The speakers in the order in which they first speak, each with something they say. A credential in that is hidden, as in the text that is searched. */
export async function listSpeakers(db: Pick<Db, 'withOrg'>, objects: SpeakerObjects, reader: FileReader, input: { orgId: string; fileId: string }): Promise<KnowledgeSpeakers> {
  const { file, objectId } = await db.withOrg(input.orgId, (tx) => transcriptOf(tx, input.fileId), { name: 'knowledge.speakers.list', files: reader })
  const speakers = speakersIn(await textOf(objects, input.orgId, objectId)).slice(0, KNOWLEDGE_SPEAKERS_MAX)
  return {
    version: file.currentVersion,
    speakers: speakers.map((s) => {
      const { text, refuse } = hideInText(s.example)
      return { ...s, example: refuse ? '' : firstWords(text) }
    }),
  }
}

/** What stands for each label from now on; 400 for one that is not in the text. */
async function checkedNames(tx: OrgTx, markdown: string, body: KnowledgeSpeakersBody): Promise<Map<string, string>> {
  const labels = new Set(speakersIn(markdown).map((s) => s.label))
  const names = new Map<string, string>()
  for (const [i, { label, name }] of body.names.entries()) {
    if (!labels.has(label) || names.has(label)) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.names.${i}.label`, message: 'is not a speaker of this text, or stands here twice' }] })
    const written = speakerName(await enforceText(tx, name, KNOWLEDGE_SPEAKER_NAME_MAX_CHARS))
    if (written !== label) names.set(label, written)
  }
  return names
}

/** A person says whose voices they are. Answers the file with its new version, or as it is when nothing changes. */
export async function nameSpeakers(db: Pick<Db, 'withOrg'>, ctx: KnowledgeContext, objects: SpeakerObjects, actor: KnowledgeActor, input: { orgId: string; fileId: string; body: KnowledgeSpeakersBody }): Promise<KnowledgeFile> {
  const { orgId, fileId, body } = input
  const files = { userId: actor.userId }
  const before = await db.withOrg(orgId, (tx) => transcriptOf(tx, fileId, { version: body.version }), { name: 'knowledge.speakers.plan', files })
  const markdown = await textOf(objects, orgId, before.objectId)
  const names = await db.withOrg(orgId, (tx) => checkedNames(tx, markdown, body), { name: 'knowledge.speakers.names', files })
  if (names.size === 0) return fileJson(before.file)

  const bytes = new TextEncoder().encode(withSpeakerNames(markdown, names))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const ref = await objects.beginServerUpload({ orgId, class: 'knowledge', contentType: 'text/markdown' })
  let named: KnowledgeFile | null = null
  try {
    await objects.putServerPart(ref, 1, bytes, bytes.byteLength)
    await objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes: bytes.byteLength, sha256, fileName: `${before.file.name.replace(/\.[a-z0-9]{2,4}$/i, '')}.md`, contentType: 'text/markdown', createdBy: actor.userId, ownerRef: ownerRefOf(fileId), files, lock: lockKnowledgeOf(fileId) },
      async (tx, object) => {
        const { file, objectId } = await transcriptOf(tx, fileId, { lock: true, version: body.version })
        if (objectId !== before.objectId) throw changed()
        checkLimits(ctx, await usageOf(tx, file.projectId), { newFiles: 0, addBytes: bytes.byteLength })
        const from = file.currentVersion
        const { version } = await nextVersion(tx, actor, file.projectId, file.name, file.kind, file)
        await insertVersion(tx, actor, { fileId, version, objectId: object.id, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256, uploadedBy: actor.userId })
        await keepDecision(tx, fileId, from, version)
        await moveRecording(tx, fileId, from, version)
        await recordAdded(tx, ctx, actor, { fileId, projectId: file.projectId, version, kind: file.kind, sizeBytes: bytes.byteLength, contentType: 'text/markdown' })
        await recordRecording(tx, ctx.audit, 'specs.knowledge.speakers_named', actor, fileId, { version, named: names.size })
        await tx.named('knowledge.speakers.processing')`update knowledge_files set status = 'processing', updated_at = now() where id = ${fileId} and org_id = ${orgId}`
        await enqueueIngest(tx, { orgId, fileId, version, suffix: object.id })
        named = fileJson(await requireFile(tx, fileId))
      },
    )
  } catch (err) {
    await objects.abortServerUpload(ref).catch(() => undefined)
    throw err
  }
  return named!
}

/** A person decided that personal data in the text stays: the same words are not asked about again. */
async function keepDecision(tx: OrgTx, fileId: string, from: number, to: number): Promise<void> {
  await tx.named('knowledge.speakers.keep_decision')`
    update knowledge_versions v set personal_data = b.personal_data, personal_data_found = b.personal_data_found, personal_data_at = b.personal_data_at,
      personal_data_decision = b.personal_data_decision, personal_data_by = b.personal_data_by
    from knowledge_versions b
    where v.file_id = ${fileId} and v.version = ${to} and v.org_id = ${tx.orgId} and b.file_id = v.file_id and b.org_id = v.org_id and b.version = ${from} and b.personal_data = 'kept'`
}
