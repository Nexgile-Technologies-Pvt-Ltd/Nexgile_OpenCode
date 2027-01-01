/**
 * An app behind a preview address that does not run (SHW-2): the workspace's runner starts it again as it was started before, and a waiting page says how
 * far it is. The runner keeps the command and the folder; from here it hears only which app, never what to start.
 */
import { PreviewStartResult } from '@nexgile/platform-client/internal'
import type { AppDeps } from '../../http/deps.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import type { PreviewRow } from './store.ts'

const START_MS = 15_000
/** Everybody who waits for the same app asks once in this time. */
const SAME_MS = 1_000
const MOST_KEPT = 10_000

export class Starting {
  private readonly asked = new Map<string, { at: number; workspaceId: string; answer: Promise<PreviewStartResult | null> }>()

  constructor(private readonly deps: Pick<AppDeps, 'logger' | 'now' | 'runnerCalls'>) {}

  /** Null: the runner did not say, such as one from before SHW-2. */
  ask(orgId: string, preview: PreviewRow, workspaceId: string, again = false): Promise<PreviewStartResult | null> {
    const at = this.deps.now()
    const before = this.asked.get(preview.id)
    if (!again && before?.workspaceId === workspaceId && at - before.at < SAME_MS && at >= before.at) return before.answer
    if (this.asked.size >= MOST_KEPT) this.asked.clear()
    const answer = this.call(orgId, preview, workspaceId, again)
    this.asked.set(preview.id, { at, workspaceId, answer })
    return answer
  }

  private async call(orgId: string, preview: PreviewRow, workspaceId: string, again: boolean): Promise<PreviewStartResult | null> {
    if (preview.createdBy === null) return null
    const args = { port: preview.port, owner: preview.appOwner, ...(preview.sessionId !== null && { chat: preview.sessionId }), again }
    try {
      const said = PreviewStartResult.safeParse(await this.deps.runnerCalls.callRunner({ orgId, workspaceId }, 'previews:start', [args], { service: 'previews', actingFor: { userId: preview.createdBy }, timeoutMs: START_MS, wake: false }))
      return said.success ? said.data : null
    } catch (err) {
      if (!(err instanceof RunnerCallError)) throw err
      this.deps.logger.info('A runner did not start the app of a preview', { event: 'preview_start_failed', preview_id: preview.id, org_id: orgId, workspace_id: workspaceId, reason: err.reason, detail: err.detail })
      return null
    }
  }
}
