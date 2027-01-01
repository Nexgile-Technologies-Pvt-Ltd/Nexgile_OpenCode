/**
 * The knowledge base's settings (SAG-02 steps 4 and 5), read once at start-up with the rest of the service's
 * configuration (config.ts spreads `KNOWLEDGE_ENV` into its schema and calls `knowledgeConfigOf`). PLT-11 plans may
 * lower the limits per organisation later; these are the deployment's defaults.
 *
 * Where the converter runs (`KNOWLEDGE_EXTRACT_MODE`, step 5):
 * - `process`: a child process of platform-api with only PATH and TMPDIR in its environment (no database URL, no
 *   storage keys). It still shares the container's network, so outside development and test the service logs
 *   `knowledge.extract_unisolated` once at start-up.
 * - `service`: the separate extract service (`extract-service.ts`, no database, no secrets but its token, no NAT
 *   route), at KNOWLEDGE_EXTRACT_URL with KNOWLEDGE_EXTRACT_TOKEN.
 * Unset, staging and production use `service` when KNOWLEDGE_EXTRACT_URL is set and `process` otherwise (whether
 * production may launch with `process` is an open decision of the issue); development and test use `process`.
 *
 * Search by meaning (LNG-1) computes its vectors in the same place: beside platform-api when KNOWLEDGE_EMBED_MODEL_DIR
 * names the folder of the model (platform-api's image sets it; in development the folder `bun run models:fetch` fills is
 * taken), or in the extract service. Without either it is off, and Knowledge is searched by words.
 *
 * Recordings (DRD-14) are written down in the same place, by the models in KNOWLEDGE_SPEECH_MODEL_DIR (`bun run
 * models:fetch-speech`; the extract service's image has them when it was built with `SPEECH=parakeet`). Without them they
 * are refused.
 */
import { z } from 'zod'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { devSpeechModelDir, hasSpeechModel } from './recordings/model.ts'
import { BUILT_IN_LANGUAGES, LANGUAGE_CODE, missingLanguages } from '@nexgile/text-recognition/languages'

export const KNOWLEDGE_EXTRACT_MODES = ['process', 'service'] as const
export type KnowledgeExtractMode = (typeof KNOWLEDGE_EXTRACT_MODES)[number]

export const MiB = 1024 * 1024

/** The largest file a browser may send in one signed PUT (PLT-17's MAX_BROWSER_UPLOAD_BYTES). */
const MAX_FILE_BYTES = 480 * MiB

export interface KnowledgeConfig {
  /** KNOWLEDGE_FILE_MAX_BYTES: one file (each version); the `knowledge` object class takes this as its limit. */
  fileMaxBytes: number
  /** KNOWLEDGE_LARGE_FILE_MAX_BYTES: a PDF and a Word file (.docx), when it is more (DRD-12). */
  largeFileMaxBytes: number
  /** KNOWLEDGE_LARGE_FILE_MAX_CHARS: Markdown kept of a file that is read part by part; the parts after it are left out. */
  largeFileMaxChars: number
  /** KNOWLEDGE_PROJECT_MAX_FILES: files of one project (and organisation files of one organisation). */
  projectMaxFiles: number
  /** KNOWLEDGE_ORG_MAX_BYTES: bytes of every knowledge version of an organisation. */
  orgMaxBytes: number
  /** KNOWLEDGE_SOURCE_MAX_FILES: files of one connected source (SRC-5), which do not count toward the two limits above. */
  sourceMaxFiles: number
  /** KNOWLEDGE_SOURCE_MAX_BYTES: bytes of the current versions of one connected source's files. */
  sourceMaxBytes: number
  /** KNOWLEDGE_VERSIONS_KEPT: versions of a file; the oldest go first, never version 1 or the current one. */
  versionsKept: number
  /** KNOWLEDGE_EXTRACT_TIMEOUT_MS: the converter is killed after this (`failed`, `timeout`). */
  extractTimeoutMs: number
  /** KNOWLEDGE_EXTRACT_MAX_CHARS: Markdown read from the converter, or of one part of a long file; more is `failed`, `too_large`. */
  extractMaxChars: number
  /** KNOWLEDGE_EXTRACT_MAX_RSS_MB: the converter is killed above this resident memory (`too_large`). */
  extractMaxRssMb: number
  /** KNOWLEDGE_INGEST_CONCURRENCY: ingest jobs at a time per platform-api instance. */
  ingestConcurrency: number
  /** KNOWLEDGE_OCR_LANGUAGES: the languages text recognition reads in scans, as Tesseract's codes (`@nexgile/text-recognition`). */
  ocrLanguages: readonly string[]
  /** KNOWLEDGE_OCR_LANGUAGE_DIR: a folder with the operator's own language files; null for only those that come with the product. */
  ocrLanguageDir: string | null
  /** KNOWLEDGE_OCR_PAGE_TIMEOUT_MS: a scanned page that takes longer is read once more, with three times as long, and then not at all. */
  ocrPageTimeoutMs: number
  /** KNOWLEDGE_OCR_MAX_PAGES: scanned pages of one file that are read; the ones after them are not. */
  ocrMaxPages: number
  extractMode: KnowledgeExtractMode
  /** KNOWLEDGE_EXTRACT_URL: the extract service (`service` mode). */
  extractUrl: string | null
  /** KNOWLEDGE_EXTRACT_TOKEN: its bearer token (`service` mode); never logged. */
  extractToken: string | null
  /** Whether `extractMode` was chosen without the variable (for the start-up log). */
  extractModeDefaulted: boolean
  /** KNOWLEDGE_EMBED_MODEL_DIR: the folder of the embedding model; null: this process computes no vectors itself. */
  embedModelDir: string | null
  /** KNOWLEDGE_EMBED_THREADS: threads the model computes with. */
  embedThreads: number
  /** KNOWLEDGE_EMBED_MAX_RSS_MB: a process of the model is killed above this resident memory. */
  embedMaxRssMb: number
  /**
   * KNOWLEDGE_EMBED_FILL_PERCENT: the part of the time files from before may take the processor to get their vectors; a
   * file just uploaded never waits for it. Less for a machine that shares its processor.
   */
  embedFillPercent: number
  /** KNOWLEDGE_RECORDING_MAX_BYTES: one recording (audio or video). */
  recordingMaxBytes: number
  /** KNOWLEDGE_RECORDING_MAX_MINUTES: a longer recording is `failed`, `too_long`. */
  recordingMaxMinutes: number
  /** KNOWLEDGE_SPEECH_MODEL_DIR: the folder of the speech models; null: this process writes no recordings down itself. */
  speechModelDir: string | null
  /** KNOWLEDGE_SPEECH_THREADS: threads the speech models compute with. */
  speechThreads: number
  /** KNOWLEDGE_SPEECH_MAX_RSS_MB: the process that writes a recording down is killed above this resident memory. */
  speechMaxRssMb: number
  /** KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS: five minutes of a recording that take longer end it (`failed`, `timeout`). */
  speechStretchTimeoutMs: number
  /** KNOWLEDGE_CONNECTIONS_FAKE_URL: development and test only; the made-up document systems (SRC-2, `connections/development.ts`). */
  connectionsFakeUrl: string | null
}

export const DEFAULT_KNOWLEDGE_CONFIG: KnowledgeConfig = {
  fileMaxBytes: 50 * MiB,
  largeFileMaxBytes: 200 * MiB,
  largeFileMaxChars: 10_000_000,
  projectMaxFiles: 1000,
  orgMaxBytes: 5 * 1024 * MiB,
  sourceMaxFiles: 50_000,
  sourceMaxBytes: 20 * 1024 * MiB,
  versionsKept: 20,
  extractTimeoutMs: 60_000,
  extractMaxChars: 2_000_000,
  extractMaxRssMb: 1024,
  ingestConcurrency: 2,
  ocrLanguages: BUILT_IN_LANGUAGES,
  ocrLanguageDir: null,
  ocrPageTimeoutMs: 30_000,
  ocrMaxPages: 300,
  extractMode: 'process',
  extractUrl: null,
  extractToken: null,
  extractModeDefaulted: true,
  embedModelDir: null,
  embedThreads: 2,
  embedMaxRssMb: 1536,
  embedFillPercent: 50,
  recordingMaxBytes: MAX_FILE_BYTES,
  recordingMaxMinutes: 180,
  speechModelDir: null,
  speechThreads: 2,
  speechMaxRssMb: 2560,
  speechStretchTimeoutMs: 20 * 60_000,
  connectionsFakeUrl: null,
}

const int = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, 'must be a whole number')
    .transform((v) => Number(v))
    .pipe(z.number().int().min(min).max(max))

/** The variables, as fields of config.ts's environment schema. */
export const KNOWLEDGE_ENV = {
  KNOWLEDGE_FILE_MAX_BYTES: int(1, MAX_FILE_BYTES).default(DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes),
  KNOWLEDGE_LARGE_FILE_MAX_BYTES: int(1, MAX_FILE_BYTES).default(DEFAULT_KNOWLEDGE_CONFIG.largeFileMaxBytes),
  KNOWLEDGE_LARGE_FILE_MAX_CHARS: int(1000, 100_000_000).default(DEFAULT_KNOWLEDGE_CONFIG.largeFileMaxChars),
  KNOWLEDGE_PROJECT_MAX_FILES: int(1, 1_000_000).default(DEFAULT_KNOWLEDGE_CONFIG.projectMaxFiles),
  KNOWLEDGE_ORG_MAX_BYTES: int(1, Number.MAX_SAFE_INTEGER).default(DEFAULT_KNOWLEDGE_CONFIG.orgMaxBytes),
  KNOWLEDGE_SOURCE_MAX_FILES: int(1, 1_000_000).default(DEFAULT_KNOWLEDGE_CONFIG.sourceMaxFiles),
  KNOWLEDGE_SOURCE_MAX_BYTES: int(1, Number.MAX_SAFE_INTEGER).default(DEFAULT_KNOWLEDGE_CONFIG.sourceMaxBytes),
  KNOWLEDGE_VERSIONS_KEPT: int(2, 1000).default(DEFAULT_KNOWLEDGE_CONFIG.versionsKept),
  KNOWLEDGE_EXTRACT_TIMEOUT_MS: int(1000, 3_600_000).default(DEFAULT_KNOWLEDGE_CONFIG.extractTimeoutMs),
  KNOWLEDGE_EXTRACT_MAX_CHARS: int(1000, 100_000_000).default(DEFAULT_KNOWLEDGE_CONFIG.extractMaxChars),
  KNOWLEDGE_EXTRACT_MAX_RSS_MB: int(64, 65_536).default(DEFAULT_KNOWLEDGE_CONFIG.extractMaxRssMb),
  KNOWLEDGE_INGEST_CONCURRENCY: int(1, 64).default(DEFAULT_KNOWLEDGE_CONFIG.ingestConcurrency),
  KNOWLEDGE_OCR_LANGUAGES: z
    .string()
    .transform((v) => [...new Set(v.split(',').map((code) => code.trim()))])
    .pipe(z.array(z.string().regex(LANGUAGE_CODE, 'must be codes of Tesseract such as eng,deu')).min(1).max(10))
    .default([...DEFAULT_KNOWLEDGE_CONFIG.ocrLanguages]),
  KNOWLEDGE_OCR_LANGUAGE_DIR: z.string().max(1024).optional(),
  KNOWLEDGE_OCR_PAGE_TIMEOUT_MS: int(1000, 600_000).default(DEFAULT_KNOWLEDGE_CONFIG.ocrPageTimeoutMs),
  KNOWLEDGE_OCR_MAX_PAGES: int(1, 10_000).default(DEFAULT_KNOWLEDGE_CONFIG.ocrMaxPages),
  KNOWLEDGE_EXTRACT_MODE: z.enum(KNOWLEDGE_EXTRACT_MODES).optional(),
  KNOWLEDGE_EXTRACT_URL: z.string().max(2048).optional(),
  KNOWLEDGE_EXTRACT_TOKEN: z.string().max(512).optional(),
  KNOWLEDGE_EMBED_MODEL_DIR: z.string().max(4096).optional(),
  KNOWLEDGE_EMBED_THREADS: int(1, 64).default(DEFAULT_KNOWLEDGE_CONFIG.embedThreads),
  KNOWLEDGE_EMBED_MAX_RSS_MB: int(512, 65_536).default(DEFAULT_KNOWLEDGE_CONFIG.embedMaxRssMb),
  KNOWLEDGE_EMBED_FILL_PERCENT: int(1, 100).default(DEFAULT_KNOWLEDGE_CONFIG.embedFillPercent),
  KNOWLEDGE_RECORDING_MAX_BYTES: int(1, MAX_FILE_BYTES).default(DEFAULT_KNOWLEDGE_CONFIG.recordingMaxBytes),
  KNOWLEDGE_RECORDING_MAX_MINUTES: int(1, 24 * 60).default(DEFAULT_KNOWLEDGE_CONFIG.recordingMaxMinutes),
  KNOWLEDGE_SPEECH_MODEL_DIR: z.string().max(4096).optional(),
  KNOWLEDGE_SPEECH_THREADS: int(1, 64).default(DEFAULT_KNOWLEDGE_CONFIG.speechThreads),
  KNOWLEDGE_SPEECH_MAX_RSS_MB: int(1024, 65_536).default(DEFAULT_KNOWLEDGE_CONFIG.speechMaxRssMb),
  KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS: int(60_000, 6 * 3_600_000).default(DEFAULT_KNOWLEDGE_CONFIG.speechStretchTimeoutMs),
  KNOWLEDGE_CONNECTIONS_FAKE_URL: z.string().max(2048).optional(),
} as const

const KnowledgeEnvSchema = z.object(KNOWLEDGE_ENV)
export type KnowledgeEnv = z.output<typeof KnowledgeEnvSchema>

/** What is wrong with the languages of text recognition, in words for the operator. */
export const languageProblems = (languages: readonly string[], dir: string | null): string[] =>
  missingLanguages(languages, dir).map((code) => `KNOWLEDGE_OCR_LANGUAGES: there is no ${code}.traineddata${dir ? '' : '; put it into a folder and name that in KNOWLEDGE_OCR_LANGUAGE_DIR'} (docs/specs/knowledge.md)`)

/** The settings from the parsed variables; each problem is pushed to `problems` (start-up then stops). */
export function knowledgeConfigOf(e: KnowledgeEnv, env: string, problems: string[]): KnowledgeConfig {
  const cloud = env === 'staging' || env === 'production'
  const url = e.KNOWLEDGE_EXTRACT_URL?.trim() || null
  const token = e.KNOWLEDGE_EXTRACT_TOKEN || null
  const mode: KnowledgeExtractMode = e.KNOWLEDGE_EXTRACT_MODE ?? (cloud && url ? 'service' : 'process')
  if (mode === 'service') {
    if (!url) problems.push('KNOWLEDGE_EXTRACT_URL: must be set when KNOWLEDGE_EXTRACT_MODE is service (the extract service, docs/specs/knowledge.md)')
    else {
      let parsed: URL | null = null
      try {
        parsed = new URL(url)
      } catch {
        parsed = null
      }
      if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
        problems.push('KNOWLEDGE_EXTRACT_URL: must be an http or https URL without a user name or password')
      }
    }
    if (!token || token.length < 32) problems.push('KNOWLEDGE_EXTRACT_TOKEN: must be set to at least 32 characters when KNOWLEDGE_EXTRACT_MODE is service')
  }
  const languageDir = e.KNOWLEDGE_OCR_LANGUAGE_DIR?.trim() || null
  const fake = e.KNOWLEDGE_CONNECTIONS_FAKE_URL?.trim() || null
  if (fake !== null && env !== 'development' && env !== 'test') problems.push(`KNOWLEDGE_CONNECTIONS_FAKE_URL: refused in ${env} (it is for development and tests: the made-up document systems)`)
  else if (fake !== null && !/^http:\/\/[^\s/@]+\/?$/.test(fake)) problems.push('KNOWLEDGE_CONNECTIONS_FAKE_URL: must be an http address without a path, such as http://127.0.0.1:4140')
  // In service mode the languages are the extract service's own business
  if (mode === 'process') problems.push(...languageProblems(e.KNOWLEDGE_OCR_LANGUAGES, languageDir))
  // in development the folder that `bun run models:fetch` fills, once it did; an empty variable keeps it off
  const named = e.KNOWLEDGE_EMBED_MODEL_DIR?.trim()
  const modelDir = named || (named === undefined && env === 'development' && hasModelFiles(devModelDir()) ? devModelDir() : null)
  if (modelDir && mode === 'process' && !hasModelFiles(modelDir)) problems.push('KNOWLEDGE_EMBED_MODEL_DIR: the folder does not hold the embedding model; bring it with `bun run models:fetch <folder>`, or leave the variable out to search by words only')
  const speechNamed = e.KNOWLEDGE_SPEECH_MODEL_DIR?.trim()
  const speechDir = speechNamed || (speechNamed === undefined && env === 'development' && hasSpeechModel(devSpeechModelDir()) ? devSpeechModelDir() : null)
  if (speechDir && mode === 'process' && !hasSpeechModel(speechDir)) problems.push('KNOWLEDGE_SPEECH_MODEL_DIR: the folder does not hold the speech models; bring them with `bun run models:fetch-speech <folder>`, or leave the variable out to refuse recordings')
  return {
    fileMaxBytes: e.KNOWLEDGE_FILE_MAX_BYTES,
    largeFileMaxBytes: e.KNOWLEDGE_LARGE_FILE_MAX_BYTES,
    largeFileMaxChars: e.KNOWLEDGE_LARGE_FILE_MAX_CHARS,
    projectMaxFiles: e.KNOWLEDGE_PROJECT_MAX_FILES,
    orgMaxBytes: e.KNOWLEDGE_ORG_MAX_BYTES,
    sourceMaxFiles: e.KNOWLEDGE_SOURCE_MAX_FILES,
    sourceMaxBytes: e.KNOWLEDGE_SOURCE_MAX_BYTES,
    versionsKept: e.KNOWLEDGE_VERSIONS_KEPT,
    extractTimeoutMs: e.KNOWLEDGE_EXTRACT_TIMEOUT_MS,
    extractMaxChars: e.KNOWLEDGE_EXTRACT_MAX_CHARS,
    extractMaxRssMb: e.KNOWLEDGE_EXTRACT_MAX_RSS_MB,
    ingestConcurrency: e.KNOWLEDGE_INGEST_CONCURRENCY,
    ocrLanguages: e.KNOWLEDGE_OCR_LANGUAGES,
    ocrLanguageDir: languageDir,
    ocrPageTimeoutMs: e.KNOWLEDGE_OCR_PAGE_TIMEOUT_MS,
    ocrMaxPages: e.KNOWLEDGE_OCR_MAX_PAGES,
    extractMode: mode,
    extractUrl: url,
    extractToken: token,
    extractModeDefaulted: e.KNOWLEDGE_EXTRACT_MODE === undefined,
    embedModelDir: modelDir,
    embedThreads: e.KNOWLEDGE_EMBED_THREADS,
    embedMaxRssMb: e.KNOWLEDGE_EMBED_MAX_RSS_MB,
    embedFillPercent: e.KNOWLEDGE_EMBED_FILL_PERCENT,
    recordingMaxBytes: e.KNOWLEDGE_RECORDING_MAX_BYTES,
    recordingMaxMinutes: e.KNOWLEDGE_RECORDING_MAX_MINUTES,
    speechModelDir: speechDir,
    speechThreads: e.KNOWLEDGE_SPEECH_THREADS,
    speechMaxRssMb: e.KNOWLEDGE_SPEECH_MAX_RSS_MB,
    speechStretchTimeoutMs: e.KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS,
    connectionsFakeUrl: fake,
  }
}

/** Whether start-up logs `knowledge.extract_unisolated`: the converter shares platform-api's network outside development and test. */
export function extractUnisolated(config: Pick<KnowledgeConfig, 'extractMode'>, env: string): boolean {
  return config.extractMode === 'process' && env !== 'development' && env !== 'test'
}
