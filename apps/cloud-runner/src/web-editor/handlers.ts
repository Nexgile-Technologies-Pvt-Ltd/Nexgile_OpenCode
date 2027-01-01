import { WebEditorOpenArgs, WebEditorPersonArgs, type WebEditorOpenResult } from '@nexgile/platform-client/internal'
import type { WebEditorStatus } from '@nexgile/platform-client'
import type { RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { WebEditors } from './editors.ts'

/** The channels of the editor in the browser (SHW-6), for platform-api's web-editor service only. Null: a runner whose commands have no sandbox, or without a platform. */
export function registerWebEditorHandlers(server: RpcServer, editors: Pick<WebEditors, 'open' | 'state' | 'close'> | null): void {
  const there = () => {
    if (!editors) throw new Error('The editor in the browser is not set up on this runner.')
    return editors
  }
  server.handle(RPC_CHANNELS.webEditor.OPEN, async (_ctx, args: unknown): Promise<WebEditorOpenResult> => there().open(WebEditorOpenArgs.parse(args)))
  server.handle(RPC_CHANNELS.webEditor.STATE, async (_ctx, args: unknown): Promise<WebEditorStatus> => there().state(WebEditorPersonArgs.parse(args).person))
  server.handle(RPC_CHANNELS.webEditor.CLOSE, async (_ctx, args: unknown): Promise<WebEditorStatus> => there().close(WebEditorPersonArgs.parse(args).person))
}
