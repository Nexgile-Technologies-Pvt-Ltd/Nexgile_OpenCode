/**
 * A session's artifact callbacks (ART-08, #241): what both backends' tools call through
 * session-tools-core `ctx.artifacts`. They go to the process's one `ArtifactService`, so an
 * agent's write is queued with the app's and pushed to every window as `artifacts:changed`.
 * Provenance is the session's facts read at each call (its turn, project and thread then), never
 * a tool input field.
 */
import type { ArtifactConfig, ArtifactListFilters } from '@nexgile/core/types'
import type { ArtifactsToolCallbacks, ArtifactToolSummary, ArtifactToolWriteResult } from '@nexgile/session-tools-core'
import { ArtifactStaleError, ArtifactStoreError } from '@nexgile/shared/artifacts/store'
import type { ArtifactSessionFacts } from './provenance'
import { resolveArtifactProvenance } from './provenance'
import type { ArtifactService, ArtifactWorkspace } from './service'

export interface ArtifactsToolCallbacksDeps {
  service: ArtifactService
  workspace: ArtifactWorkspace
  /** The session's facts as they are now (read on every call: its turn, project and thread change). */
  facts: () => ArtifactSessionFacts
}

export function toArtifactToolSummary(config: ArtifactConfig): ArtifactToolSummary {
  return {
    id: config.id,
    type: config.type,
    name: config.name,
    description: config.description,
    icon: config.icon,
    ...(config.language ? { language: config.language } : {}),
    currentVersion: config.currentVersion,
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
    ...(config.provenance.projectId ? { projectId: config.provenance.projectId } : {}),
    ...(config.provenance.threadId ? { threadId: config.provenance.threadId } : {}),
    sessionId: config.provenance.sessionId,
    ...(config.pinned ? { pinned: true } : {}),
  }
}

/** A store refusal as a tool result (a stale base carries the current version and content). */
function refusal(error: unknown): ArtifactToolWriteResult {
  if (error instanceof ArtifactStaleError) {
    return { ok: false, problem: 'stale_base', message: error.message, currentVersion: error.current.n, currentContent: error.content }
  }
  if (error instanceof ArtifactStoreError) {
    return { ok: false, problem: error.problem, message: error.message, ...(error.field ? { field: error.field } : {}) }
  }
  throw error
}

export function buildArtifactsToolCallbacks(deps: ArtifactsToolCallbacksDeps): ArtifactsToolCallbacks {
  const { service, workspace } = deps

  return {
    async listArtifacts(filters = {}) {
      const facts = deps.facts()
      const projectId = resolveArtifactProvenance(facts).provenance.projectId
      const scope = filters.scope ?? (projectId ? 'project' : 'workspace')
      const listFilters: ArtifactListFilters = {
        ...(filters.type !== undefined ? { type: filters.type } : {}),
        ...(filters.query ? { query: filters.query } : {}),
      }
      if (scope === 'session') listFilters.sessionId = facts.sessionId
      // A chat with no project asking for its project's artifacts gets its own
      if (scope === 'project') {
        if (projectId) listFilters.projectId = projectId
        else listFilters.sessionId = facts.sessionId
      }
      return (await service.list(workspace, listFilters)).map(toArtifactToolSummary)
    },

    async readArtifact(id, version) {
      const read = await service.getVersion(workspace, id, version).catch((error: unknown) => {
        if (error instanceof ArtifactStoreError && error.problem === 'not_found') return null
        throw error
      })
      if (!read) return null
      if ('error' in read) throw new Error(`Version ${read.version} of "${read.config.name}" cannot be read: its files are damaged.`)
      return {
        artifact: toArtifactToolSummary(read.config),
        version: read.version.n,
        content: read.content,
        ...(read.version.changeNote ? { changeNote: read.version.changeNote } : {}),
      }
    },

    async createArtifact(input) {
      try {
        const written = await service.create(
          workspace,
          {
            type: input.type,
            name: input.name,
            description: input.description,
            icon: input.icon,
            ...(input.language ? { language: input.language } : {}),
            content: input.content,
          },
          { kind: 'agent', facts: deps.facts() },
        )
        return { ok: true, artifact: toArtifactToolSummary(written.config), version: written.version.n }
      } catch (error) {
        return refusal(error)
      }
    },

    async updateArtifact(input) {
      try {
        const written = await service.update(
          workspace,
          input.id,
          {
            base: input.base,
            ...(input.content !== undefined ? { content: input.content } : {}),
            ...(input.edits !== undefined ? { edits: input.edits } : {}),
            ...(input.changeNote ? { changeNote: input.changeNote } : {}),
          },
          { kind: 'agent', facts: deps.facts() },
        )
        return { ok: true, artifact: toArtifactToolSummary(written.config), version: written.version.n }
      } catch (error) {
        return refusal(error)
      }
    },
  }
}
