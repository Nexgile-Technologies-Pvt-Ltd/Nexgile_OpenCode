/**
 * A connection in a YAML file, for a command that needs no settings of the Runtime: `try-read` and `check-map`. docs/agents/databases.md,
 * http.md, mcp.md, other-agents.md, ready-connections.md, servicenow.md, sharepoint.md, web.md and file-places.md say what stands in "settings:".
 */
import { readFileSync } from 'node:fs'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { needsNoSecret } from '@nexgile/agent-runtime/connectors'
import { a2aSettingsProblem, createA2aConnector, MemoryBook } from '@nexgile/agent-runtime/connectors/a2a'
import { appSettingsProblem, createAppConnector } from '@nexgile/agent-runtime/connectors/app'
import { createHttpConnector, httpSettingsProblem } from '@nexgile/agent-runtime/connectors/http'
import { createMcpConnector, type McpConnection, mcpSettingsProblem } from '@nexgile/agent-runtime/connectors/mcp'
import { createServiceNowConnector, serviceNowSettingsProblem } from '@nexgile/agent-runtime/connectors/servicenow'
import { createSftpConnector, sftpSettingsProblem } from '@nexgile/agent-runtime/connectors/sftp'
import { createGitConnector, gitSettingsProblem } from '@nexgile/agent-runtime/connectors/git'
import { createSharePointConnector, sharePointSettingsProblem } from '@nexgile/agent-runtime/connectors/sharepoint'
import { createSqlConnector, settingsProblem } from '@nexgile/agent-runtime/connectors/sql'
import { createWebConnector, webSettingsProblem } from '@nexgile/agent-runtime/connectors/web'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { WrongCall } from './draft-map-file.ts'

const PlaceSchema = z.union([z.strictObject({ env: z.string().min(1) }), z.strictObject({ file: z.string().min(1) })])
type Place = z.infer<typeof PlaceSchema>
const SettingsSchema = z.record(z.string(), z.json())
const DatabaseFile = z.strictObject({ kind: z.literal('sql').optional(), settings: SettingsSchema, password: PlaceSchema.optional() })
const ServerFile = z.strictObject({ kind: z.enum(['a2a', 'app', 'git', 'http', 'mcp', 'servicenow', 'sftp', 'sharepoint', 'web']), settings: SettingsSchema, secret: PlaceSchema.optional() })

/** What is wrong with the settings of a kind. */
const PROBLEM_OF = { a2a: a2aSettingsProblem, app: (settings: unknown) => appSettingsProblem(settings), git: gitSettingsProblem, http: httpSettingsProblem, mcp: mcpSettingsProblem, servicenow: serviceNowSettingsProblem, sftp: sftpSettingsProblem, sharepoint: sharePointSettingsProblem, web: webSettingsProblem }
type ServerKind = keyof typeof PROBLEM_OF
const isServerKind = (kind: unknown): kind is ServerKind => typeof kind === 'string' && Object.hasOwn(PROBLEM_OF, kind)

export type OpenedConnection = { path: string } & (
  | { kind: 'sql'; connector: ReturnType<typeof createSqlConnector> }
  | { kind: 'a2a'; connection: { settings: JsonObject; secret: string | null }; connector: ReturnType<typeof createA2aConnector> }
  | { kind: 'app'; settings: JsonObject; connector: ReturnType<typeof createAppConnector> }
  | { kind: 'git'; connector: ReturnType<typeof createGitConnector> }
  | { kind: 'http'; connector: ReturnType<typeof createHttpConnector> }
  | { kind: 'mcp'; connection: McpConnection; connector: ReturnType<typeof createMcpConnector> }
  | { kind: 'servicenow'; connector: ReturnType<typeof createServiceNowConnector> }
  | { kind: 'sftp'; connector: ReturnType<typeof createSftpConnector> }
  | { kind: 'sharepoint'; connector: ReturnType<typeof createSharePointConnector> }
  | { kind: 'web'; connector: ReturnType<typeof createWebConnector> }
)

/** Reads the file and its secret. Nothing is called yet. The messages name fields and never a value: somebody may have written the password itself. */
export function openConnectionFile(path: string, env: Record<string, string | undefined>): OpenedConnection {
  const given = yamlIn(path)
  const kind = typeof given === 'object' && given !== null && 'kind' in given ? given.kind : undefined
  if (!isServerKind(kind)) {
    const file = DatabaseFile.safeParse(given)
    if (!file.success) throw new WrongCall(`${path}: it needs "settings:" and "password: { env: NAME }" or "password: { file: /path }".`)
    const problem = settingsProblem(file.data.settings)
    if (problem !== null) throw new WrongCall(`${path}: ${problem}`)
    const { settings, password: place } = file.data
    if (!place && !needsNoSecret(settings)) throw new WrongCall(`${path}: it needs "password: { env: NAME }" or "password: { file: /path }".`)
    const connection = { settings: settings as JsonObject, password: place ? secretAt(place, env) : '' }
    return { kind: 'sql', path, connector: createSqlConnector({ connectionOf: () => Promise.resolve(connection) }) }
  }
  const file = ServerFile.safeParse(given)
  if (!file.success) throw new WrongCall(`${path}: it needs "kind: ${kind}", "settings:" and "secret: { env: NAME }" or "secret: { file: /path }".`)
  const { settings, secret: place } = file.data
  const problem = PROBLEM_OF[kind](settings)
  if (problem !== null) throw new WrongCall(`${path}: ${problem}`)
  if (!place && !needsNoSecret(settings)) throw new WrongCall(`${path}: "${kind === 'web' ? 'search' : settings.sign_in === 'none' ? 'client_certificate' : 'sign_in'}" needs a secret. Write "secret: { env: NAME }" or "secret: { file: /path }".`)
  const connection = { settings: settings as JsonObject, secret: place ? secretAt(place, env) : null }
  const options = { connectionOf: () => Promise.resolve(connection) }
  switch (kind) {
    // nobody can call a command, so it asks how a task stands
    case 'a2a': return { kind, path, connection, connector: createA2aConnector({ ...options, talks: new MemoryBook() }) }
    case 'app': return { kind, path, settings: connection.settings, connector: createAppConnector(options) }
    case 'git': return { kind, path, connector: createGitConnector(options) }
    case 'http': return { kind, path, connector: createHttpConnector(options) }
    case 'mcp': return { kind, path, connection, connector: createMcpConnector(options) }
    case 'servicenow': return { kind, path, connector: createServiceNowConnector(options) }
    case 'sftp': return { kind, path, connector: createSftpConnector(options) }
    case 'sharepoint': return { kind, path, connector: createSharePointConnector(options) }
    case 'web': return { kind, path, connector: createWebConnector({ ...options, browserFor: () => ({ why: 'This command has no sealed box, so it opens no browser. Try this read in Studio, or in a test of the package.' }) }) }
  }
}
export function yamlIn(path: string): unknown {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    throw new WrongCall(`${path} cannot be read.`)
  }
  try {
    return parseYaml(text)
  } catch {
    throw new WrongCall(`${path} is no YAML.`)
  }
}

function secretAt(place: Place, env: Record<string, string | undefined>): string {
  let secret: string | undefined
  if ('env' in place) secret = env[place.env]
  else {
    try {
      // a file made with an editor ends with a line feed, which no password has
      secret = readFileSync(place.file, 'utf8').replace(/\r?\n$/, '')
    } catch {
      throw new WrongCall(`${place.file} cannot be read.`)
    }
  }
  if (!secret) throw new WrongCall('env' in place ? `The variable ${place.env} is empty or not set.` : `${place.file} is empty.`)
  return secret
}
