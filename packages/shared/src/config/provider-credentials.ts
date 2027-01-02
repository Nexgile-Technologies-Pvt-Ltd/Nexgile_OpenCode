/**
 * Runtime credentials of the PRV-01 providers that do not use a plain API key:
 *
 * - **Qwen Code** reads its token from the official Qwen client's OAuth file
 *   (`~/.qwen/oauth_creds.json`), refreshes it shortly before it expires and writes
 *   the new token back, as the reference does. The file's `resource_url` is the
 *   endpoint.
 * - **GCP Vertex AI** takes a project id, a region and a service-account key file, a
 *   pasted credentials JSON (kept in the credential store and written to a private
 *   temp file only for the backend process), or application default credentials.
 *   Gemini runs through the Pi SDK (`GOOGLE_CLOUD_*` env), Claude through the Claude
 *   Agent SDK (`CLAUDE_CODE_USE_VERTEX`, `ANTHROPIC_VERTEX_PROJECT_ID`,
 *   `CLOUD_ML_REGION`).
 *
 * Node-only (fs, os): never import from the renderer.
 */

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { saveFileSync } from '../utils/files.ts'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import {
  QWEN_CODE_DEFAULT_BASE_URL,
  QWEN_CODE_DEFAULT_CREDENTIALS_PATH,
  VERTEX_DEFAULT_REGION,
  type VertexConnectionConfig,
} from './provider-catalog.ts'
import { registerVertexCredentialsFileWriter } from './llm-connections.ts'

// ============================================================
// Qwen Code
// ============================================================

export const QWEN_OAUTH_TOKEN_ENDPOINT = 'https://chat.qwen.ai/api/v1/oauth2/token'
/** The official Qwen client's public OAuth client id (as used by the reference). */
export const QWEN_OAUTH_CLIENT_ID = 'f0304373b74a44d2b584a3fb70ca9e56' // gitleaks:allow: a public OAuth client ID, not a secret (OPS-05)
const TOKEN_REFRESH_BUFFER_MS = 30_000

export interface QwenOAuthCredentials {
  access_token: string
  refresh_token: string
  token_type?: string
  expiry_date: number
  resource_url?: string
}

/** `~/…` and relative paths resolve like the reference; empty means the default file. */
export function resolveQwenCredentialsPath(path?: string | null): string {
  const raw = path?.trim() || QWEN_CODE_DEFAULT_CREDENTIALS_PATH
  if (raw === '~') return homedir()
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return join(homedir(), raw.slice(2))
  return isAbsolute(raw) ? raw : resolve(raw)
}

/** The endpoint a Qwen credentials file points at, always `https://…/v1`. */
export function qwenCodeBaseUrl(credentials: Pick<QwenOAuthCredentials, 'resource_url'> | null | undefined): string {
  let url = credentials?.resource_url?.trim() || QWEN_CODE_DEFAULT_BASE_URL
  if (!/^https?:\/\//.test(url)) url = `https://${url}`
  url = url.replace(/\/+$/, '')
  return url.endsWith('/v1') ? url : `${url}/v1`
}

export function readQwenCodeCredentials(path?: string | null): QwenOAuthCredentials {
  const file = resolveQwenCredentialsPath(path)
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf-8'))
  } catch (error) {
    throw new Error(`Could not read the Qwen Code credentials file at ${file}: ${error instanceof Error ? error.message : error}`)
  }
  const creds = parsed as Partial<QwenOAuthCredentials>
  if (!creds || typeof creds.access_token !== 'string' || !creds.access_token) {
    throw new Error(`The Qwen Code credentials file at ${file} has no access_token. Sign in with the Qwen client again.`)
  }
  return {
    access_token: creds.access_token,
    refresh_token: typeof creds.refresh_token === 'string' ? creds.refresh_token : '',
    token_type: creds.token_type,
    expiry_date: typeof creds.expiry_date === 'number' ? creds.expiry_date : 0,
    resource_url: creds.resource_url,
  }
}

export function isQwenTokenValid(credentials: QwenOAuthCredentials, now = Date.now()): boolean {
  return !!credentials.expiry_date && now < credentials.expiry_date - TOKEN_REFRESH_BUFFER_MS
}

const qwenRefreshes = new Map<string, Promise<QwenOAuthCredentials>>()

/** Refresh the token with the file's refresh token and write the result back to the file. */
export async function refreshQwenCodeCredentials(
  credentials: QwenOAuthCredentials,
  path?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<QwenOAuthCredentials> {
  if (!credentials.refresh_token) throw new Error('The Qwen Code credentials have no refresh token. Sign in with the Qwen client again.')
  const response = await fetchImpl(QWEN_OAUTH_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: credentials.refresh_token,
      client_id: QWEN_OAUTH_CLIENT_ID,
    }).toString(),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`Qwen Code token refresh failed: ${response.status} ${response.statusText}${text ? `. ${text.slice(0, 300)}` : ''}`)
  }
  const data = await response.json() as { access_token?: string; refresh_token?: string; token_type?: string; expires_in?: number; error?: string; error_description?: string }
  if (data.error || !data.access_token) {
    throw new Error(`Qwen Code token refresh failed: ${data.error ?? 'no access token'}${data.error_description ? ` - ${data.error_description}` : ''}`)
  }
  const next: QwenOAuthCredentials = {
    ...credentials,
    access_token: data.access_token,
    token_type: data.token_type ?? credentials.token_type,
    refresh_token: data.refresh_token || credentials.refresh_token,
    expiry_date: Date.now() + (data.expires_in ?? 3600) * 1000,
  }
  try {
    saveFileSync(resolveQwenCredentialsPath(path), JSON.stringify(next, null, 2), 0o600)
  } catch {
    // Keep the refreshed token in memory even if the file cannot be written (as the reference does).
  }
  return next
}

/**
 * A valid Qwen Code access token and the endpoint it is for. Refreshes once per file
 * at a time when the token is about to expire.
 */
export async function getQwenCodeAccess(
  path?: string | null,
  options: { fetchImpl?: typeof fetch; now?: number } = {},
): Promise<{ accessToken: string; baseUrl: string }> {
  const file = resolveQwenCredentialsPath(path)
  let creds = readQwenCodeCredentials(file)
  if (!isQwenTokenValid(creds, options.now)) {
    let pending = qwenRefreshes.get(file)
    if (!pending) {
      pending = refreshQwenCodeCredentials(creds, file, options.fetchImpl).finally(() => qwenRefreshes.delete(file))
      qwenRefreshes.set(file, pending)
    }
    creds = await pending
  }
  return { accessToken: creds.access_token, baseUrl: qwenCodeBaseUrl(creds) }
}

// ============================================================
// GCP Vertex AI
// ============================================================

let vertexKeyDir: string | null = null

/**
 * Write a pasted credentials JSON to a private file for the Google auth library,
 * which only reads a path. One file per content (so concurrent sessions share it),
 * in a 0700 temp folder of this process.
 */
export function writeVertexCredentialsFile(credentialsJson: string): string {
  if (!vertexKeyDir || !existsSync(vertexKeyDir)) {
    vertexKeyDir = mkdtempSync(join(tmpdir(), 'nexgile-vertex-'))
    try { chmodSync(vertexKeyDir, 0o700) } catch { /* best effort on Windows */ }
  }
  mkdirSync(vertexKeyDir, { recursive: true })
  const name = createHash('sha256').update(credentialsJson).digest('hex').slice(0, 16)
  const file = join(vertexKeyDir, `${name}.json`)
  if (!existsSync(file)) writeFileSync(file, credentialsJson, { mode: 0o600 })
  return file
}

registerVertexCredentialsFileWriter(writeVertexCredentialsFile)

/** Is this text a usable service-account / ADC JSON? Returns an error message, or null. */
export function validateVertexCredentialsJson(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { type?: unknown }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
      return 'The credentials JSON has no "type" field. Paste the whole key file.'
    }
    return null
  } catch {
    return 'The credentials JSON is not valid JSON.'
  }
}

/** The key file a Vertex connection uses: the stored JSON (written to a temp file), the key file path, or none (ADC). */
export function resolveVertexKeyFile(vertex: VertexConnectionConfig, credentialsJson?: string | null): string | undefined {
  if (credentialsJson?.trim()) return writeVertexCredentialsFile(credentialsJson.trim())
  const keyFile = vertex.keyFile?.trim()
  if (!keyFile) return undefined
  if (keyFile.startsWith('~/') || keyFile.startsWith('~\\')) return join(homedir(), keyFile.slice(2))
  return keyFile
}

/** Env for Gemini on Vertex through the Pi SDK's google-vertex provider. */
export function buildVertexGeminiEnv(vertex: VertexConnectionConfig, credentialsJson?: string | null): Record<string, string> {
  const env: Record<string, string> = {
    GOOGLE_CLOUD_PROJECT: vertex.projectId.trim(),
    GOOGLE_CLOUD_LOCATION: vertex.region?.trim() || VERTEX_DEFAULT_REGION,
  }
  const keyFile = resolveVertexKeyFile(vertex, credentialsJson)
  if (keyFile) env.GOOGLE_APPLICATION_CREDENTIALS = keyFile
  return env
}

/** Env for Claude on Vertex through the Claude Agent SDK. */
export function buildVertexClaudeEnv(vertex: VertexConnectionConfig, credentialsJson?: string | null): Record<string, string> {
  const env: Record<string, string> = {
    CLAUDE_CODE_USE_VERTEX: '1',
    ANTHROPIC_VERTEX_PROJECT_ID: vertex.projectId.trim(),
    CLOUD_ML_REGION: vertex.region?.trim() || VERTEX_DEFAULT_REGION,
  }
  const keyFile = resolveVertexKeyFile(vertex, credentialsJson)
  if (keyFile) env.GOOGLE_APPLICATION_CREDENTIALS = keyFile
  return env
}

/** Env keys the Vertex paths set, so they can be reset between connections. */
export const VERTEX_ENV_KEYS = [
  'CLAUDE_CODE_USE_VERTEX',
  'ANTHROPIC_VERTEX_PROJECT_ID',
  'CLOUD_ML_REGION',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_CLOUD_LOCATION',
] as const
