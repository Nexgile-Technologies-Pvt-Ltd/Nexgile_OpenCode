/**
 * The channels of the build of an environment (MCH-3, protocol/environment-build.ts). platform-api's `environments` service
 * is the only caller (the cloud table marks them `callers: 'platform'`), and only a workspace that was made for a build
 * answers them: any other says `not_a_build`.
 *
 * - `environmentBuild:start` (workspaceId, `EnvironmentBuildRequest`) → `EnvironmentBuildStatus`, at once: the build runs
 *   behind it. The same request a second time answers with the state of the build that runs.
 * - `environmentBuild:status` (workspaceId, `{ buildId, after? }`) → `EnvironmentBuildStatus` with the lines after `after`.
 * - `environmentBuild:stop` (workspaceId, `{ buildId }`) → `EnvironmentBuildStatus`, when everything that ran has ended.
 *
 * One machine does one build. A disk that was used before is refused (`used_disk`): what an earlier attempt left there
 * would be in the copy. A runner that was started again while it built has forgotten the build and says `unknown`; one that
 * was started again after it had finished still says `good`.
 *
 * Refusals are `HANDLER_ERROR` whose `data.reason` is the code.
 */
import { CodedError, RPC_CHANNELS, checkEnvironmentBuildRequest, checkEnvironmentBuildStatusRequest, type EnvironmentBuildRequest, type EnvironmentBuildStatus } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import { EnvironmentBuild, type BuildHost } from './build.ts'
import { readMarker } from './marker.ts'

const refusal = (reason: string, message: string) => new CodedError('HANDLER_ERROR', `${reason}: ${message}`, { reason })

export interface EnvironmentBuildsOptions {
  host: BuildHost
  /** The disk is new: nothing was written to it before this start of the runner. */
  newDisk: boolean
}

/** The one build of this machine. */
export class EnvironmentBuilds {
  private build: EnvironmentBuild | null = null
  private stopping = false

  constructor(private readonly o: EnvironmentBuildsOptions) {}

  start(request: EnvironmentBuildRequest): EnvironmentBuildStatus {
    if (this.build?.request.buildId === request.buildId) return this.build.status()
    if (this.build) throw refusal('busy', 'This machine was made for another build.')
    if (this.stopping) throw refusal('stopping', 'This machine is being stopped.')
    if (!this.o.newDisk) throw refusal('used_disk', 'The disk of this machine was used before: a build needs a new one.')
    this.build = new EnvironmentBuild(request, this.o.host)
    return this.build.status()
  }

  status(buildId: string, after: number): EnvironmentBuildStatus {
    if (this.build?.request.buildId === buildId) return this.build.status(after)
    const marker = this.build ? null : readMarker(this.o.host.dataDir)
    const sealed = marker?.buildId === buildId ? marker : null
    return {
      buildId,
      phase: sealed ? 'good' : 'unknown',
      commits: sealed?.repositories.map((r) => ({ repositoryId: r.id, branch: r.branch, commit: r.commit })) ?? [],
      reading: null,
      times: {},
      steps: [],
      error: null,
      bytes: null,
      startedAt: null,
      endedAt: sealed?.sealedAt ?? null,
      lines: [],
      more: false,
    }
  }

  async stop(buildId: string): Promise<EnvironmentBuildStatus> {
    if (this.build?.request.buildId === buildId) await this.build.stop()
    return this.status(buildId, 0)
  }

  /** The secrets that the commands of the build get now. */
  secretEnv(): Record<string, string> {
    return this.build?.secretEnv() ?? {}
  }

  get busy(): boolean {
    return this.build?.busy ?? false
  }

  /** The disk holds a build that ended well, also one of before this start of the runner. */
  get good(): boolean {
    return this.build ? this.build.good : readMarker(this.o.host.dataDir) !== null
  }

  /** The runner stops: a build that still runs ends, and no other begins. */
  async close(): Promise<void> {
    this.stopping = true
    await this.build?.stop()
  }
}

export function registerEnvironmentBuildHandlers(server: RpcServer, builds: EnvironmentBuilds | null): void {
  const checked = <T>(check: (raw: unknown) => T, raw: unknown): T => {
    try {
      return check(raw)
    } catch (error) {
      throw refusal('invalid_argument', error instanceof Error ? error.message : 'The request is not valid.')
    }
  }
  const ours = (): EnvironmentBuilds => {
    if (!builds) throw refusal('not_a_build', 'This workspace was not made for the build of an environment.')
    return builds
  }
  server.handle(RPC_CHANNELS.environmentBuild.START, async (_ctx, _workspaceId: unknown, raw: unknown) => ours().start(checked(checkEnvironmentBuildRequest, raw)))
  server.handle(RPC_CHANNELS.environmentBuild.STATUS, async (_ctx, _workspaceId: unknown, raw: unknown) => {
    const { buildId, after } = checked(checkEnvironmentBuildStatusRequest, raw)
    return ours().status(buildId, after)
  })
  server.handle(RPC_CHANNELS.environmentBuild.STOP, async (_ctx, _workspaceId: unknown, raw: unknown) => ours().stop(checked(checkEnvironmentBuildStatusRequest, raw).buildId))
}
