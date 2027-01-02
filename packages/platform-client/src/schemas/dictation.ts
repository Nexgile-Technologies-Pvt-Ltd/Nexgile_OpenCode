/**
 * EVR-3: dictation in the person's language, everywhere one writes (docs/cloud/dictation.md).
 *
 * GET    /api/v1/orgs/:orgId/ai-dictation                        ai.dictation.get         org.read          where speech is turned into text, and where it may be
 * PUT    /api/v1/orgs/:orgId/ai-dictation                        ai.dictation.put         org.update
 * POST   /api/v1/orgs/:orgId/dictation                           ai.dictation.transcribe  workspace.create  a piece of speech to text, where no workspace is
 * GET    /api/v1/orgs/:orgId/dictation/models/:model             ai.dictation.model       org.read          the files of a model that runs in the browser
 * GET    /api/v1/orgs/:orgId/dictation/models/:model/file        ai.dictation.modelFile   org.read          a part of one of them
 *
 * In a workspace the runner asks the speech service itself (`input:transcribeVoice`), with the same choice of the organisation. The sound is
 * kept nowhere: not here, not in a log, not in the audit log.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { AI_CONNECTIONS_PER_ORG, AiConnectionSlug } from './ai-settings.ts'
import { BudgetEnd } from './budgets.ts'
import { Id, Timestamp } from './common.ts'

/**
 * `any`: at each connection that can listen, or in the browser; what counts while nobody chose. `connection`: at this one, or in the browser.
 * `browser`: only there, and no sound leaves the computer.
 */
export const OrgDictationPlace = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('any') }),
  z.strictObject({ kind: z.literal('connection'), connection: AiConnectionSlug }),
  z.strictObject({ kind: z.literal('browser') }),
])
export type OrgDictationPlace = z.infer<typeof OrgDictationPlace>

/** A shared connection whose provider turns speech into text. */
export const DictationConnection = z.strictObject({
  connection: AiConnectionSlug,
  name: z.string().max(100),
  /** The model that listens. */
  model: z.string().max(200),
  /** It is asked for places without a workspace too: its provider is reached at its own address, and it is shared with every workspace. */
  isEverywhere: z.boolean(),
})
export type DictationConnection = z.infer<typeof DictationConnection>

export const OrgDictation = z.strictObject({
  place: OrgDictationPlace,
  /** The chosen connection is gone or cannot listen: until somebody chooses again, speech is turned into text in the browser only. */
  isGone: z.boolean(),
  connections: z.array(DictationConnection).max(AI_CONNECTIONS_PER_ORG),
  /** You may have speech turned into text at a connection: it costs the organisation money. In the browser it costs nothing. */
  maySend: z.boolean(),
  mayChange: z.boolean(),
  version: z.int().min(0),
  updatedAt: Timestamp.nullable(),
})
export type OrgDictation = z.infer<typeof OrgDictation>

export const PutOrgDictationBody = z.strictObject({
  /** The `version` that the page read. */
  expectedVersion: z.int().min(0).max(2_147_483_647),
  place: OrgDictationPlace,
})
export type PutOrgDictationBody = z.input<typeof PutOrgDictationBody>

/** Seconds of one piece: speech is cut at its pauses, and the longest piece without one is a good deal shorter. */
export const DICTATION_PIECE_SECONDS_MAX = 60
const BYTES_PER_SECOND = 32_000
/** 16-bit WAV with 16,000 values a second, as base64. */
export const DICTATION_AUDIO_MAX = Math.ceil(((DICTATION_PIECE_SECONDS_MAX * BYTES_PER_SECOND + 1024) * 4) / 3)

export const DictationBody = z.strictObject({
  /** 16-bit WAV with 16,000 values a second and one channel, as base64. */
  audio: z.base64().min(60).max(DICTATION_AUDIO_MAX),
  /** ISO 639-1, or `auto`. */
  language: z.string().regex(/^(?:auto|[a-z]{2})$/),
  /** Left out: the first one that may. */
  connection: AiConnectionSlug.optional(),
})
export type DictationBody = z.input<typeof DictationBody>

export const DICTATION_FAILURES = ['no_engine', 'not_allowed', 'no_audio', 'not_authenticated', 'endpoint_missing', 'request_failed', 'network', 'budget', 'busy'] as const
export type DictationFailure = (typeof DICTATION_FAILURES)[number]

export const DictationAnswer = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    text: z.string(),
    /** What the service heard, where it says so. */
    language: z.string().max(2).nullable(),
    connection: AiConnectionSlug,
  }),
  /** Nothing of the provider's own words: they may repeat the key. */
  z.strictObject({ ok: z.literal(false), code: z.enum(DICTATION_FAILURES), end: BudgetEnd.nullable() }),
])
export type DictationAnswer = z.infer<typeof DictationAnswer>

/** `DICTATION_MODELS` of `@nexgile/shared/dictation`. */
export const DictationModel = z.enum(['small', 'middle', 'large'])
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)

export const DictationModelState = z.strictObject({
  /** `copying`: the platform fetches it from its publisher for the first time; ask again. `failed`: it could not; the next question tries again. */
  state: z.enum(['ready', 'copying', 'failed']),
  copiedBytes: z.int().min(0),
  totalBytes: z.int().min(0),
})
export type DictationModelState = z.infer<typeof DictationModelState>

/** A file is fetched in parts of this size, so that a connection that breaks costs one part. */
export const DICTATION_MODEL_PART_BYTES = 16 * 1024 * 1024

const MODEL = z.strictObject({ orgId: Id, model: DictationModel })
const Device = z.enum(['cpu', 'gpu'])

export const DICTATION_ROUTES = {
  'ai.dictation.get': defineRoute({
    id: 'ai.dictation.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/ai-dictation',
    params: z.strictObject({ orgId: Id }),
    response: OrgDictation,
    auth: 'session',
    scope: 'org',
  }),
  'ai.dictation.put': defineRoute({
    id: 'ai.dictation.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/ai-dictation',
    params: z.strictObject({ orgId: Id }),
    body: PutOrgDictationBody,
    response: OrgDictation,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 1024,
    idempotency: 'supported',
  }),
  'ai.dictation.transcribe': defineRoute({
    id: 'ai.dictation.transcribe',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/dictation',
    params: z.strictObject({ orgId: Id }),
    body: DictationBody,
    response: DictationAnswer,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: DICTATION_AUDIO_MAX + 1024,
    answerSeconds: 75,
  }),
  'ai.dictation.model': defineRoute({
    id: 'ai.dictation.model',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/dictation/models/:model',
    params: MODEL,
    query: z.strictObject({ device: Device }),
    response: DictationModelState,
    auth: 'session',
    scope: 'org',
  }),
  'ai.dictation.modelFile': defineRoute({
    id: 'ai.dictation.modelFile',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/dictation/models/:model/file',
    params: MODEL,
    /** `part` counts from 0; a part has `DICTATION_MODEL_PART_BYTES`, the last one what is left. */
    query: z.strictObject({ device: Device, sha256: Sha256, part: z.coerce.number().int().min(0).max(1_000) }),
    response: { kind: 'stream', contentTypes: ['application/octet-stream'] },
    auth: 'session',
    scope: 'org',
  }),
} as const
