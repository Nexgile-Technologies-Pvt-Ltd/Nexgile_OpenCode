/**
 * The runner's environment and spec (PLT-07 step 5): the non-secret variables of `RunnerSpec.env`. Secrets come
 * through PLT-15 only, never through the environment. RUN-01's required variables in `platform` mode:
 * `NEXGILE_RUNNER_MODE`, `NEXGILE_ENV`, `NEXGILE_WORKSPACE_ID`, `NEXGILE_RUNNER_ID`, `NEXGILE_PLATFORM_URL` and
 * `NEXGILE_RUNNER_TOKEN_ISSUER`; the provider adds `NEXGILE_RUNNER_CREDENTIAL_FILE` where it puts the bootstrap file.
 *
 * Only ids and settings: no value a person typed (the workspace's or a repository's name) is ever part of the spec.
 */
import { randomBytes } from 'node:crypto'
import type { PlatformConfig } from '../../config.ts'
import { runnerLabels, volumeSpec, type RunnerProvider, type RunnerSpec } from './provider.ts'
import type { WorkspaceRow } from './store.ts'

/** A fresh single-use bootstrap token (PLT-15 checks it; until then nothing does). Never logged or stored. */
export function newBootstrapToken(): string {
  return randomBytes(32).toString('base64url')
}

export function runnerEnv(config: PlatformConfig, provider: RunnerProvider, ws: Pick<WorkspaceRow, 'id' | 'timeZone'>, runnerInstanceId: string): Record<string, string> {
  return {
    TZ: ws.timeZone,
    NEXGILE_RUNNER_MODE: 'platform',
    NEXGILE_ENV: config.env,
    NEXGILE_WORKSPACE_ID: ws.id,
    NEXGILE_RUNNER_ID: runnerInstanceId,
    NEXGILE_PLATFORM_URL: provider.runnerPlatformUrl,
    NEXGILE_RUNNER_TOKEN_ISSUER: config.publicUrl,
  }
}

/** The spec of one runner instance of `ws`. */
export function runnerSpec(config: PlatformConfig, provider: RunnerProvider, ws: WorkspaceRow, instance: { id: string; image: string }): RunnerSpec {
  return {
    orgId: ws.orgId,
    workspaceId: ws.id,
    runnerInstanceId: instance.id,
    image: instance.image,
    resourceClass: ws.resourceClass,
    volume: volumeSpec(ws.resourceClass),
    env: runnerEnv(config, provider, ws, instance.id),
    bootstrapToken: newBootstrapToken(),
    security: { profile: 'none' },
    labels: runnerLabels({ orgId: ws.orgId, workspaceId: ws.id, runnerInstanceId: instance.id }),
  }
}
