import { CONFIG_DIR } from '../../config/paths.ts';
import { isSandboxForced, SANDBOX_DATABASE_ENV, SANDBOX_SERVICES_ENV } from '../../sandbox/settings.ts';
import { ENGINE_TEMP_ENV, engineTempFolder } from '../../sandbox/engine-output.ts';
import { ownChatPorts, SANDBOX_CHAT_PORTS_ENV } from '../../sandbox/chat-ports.ts';
import { databaseOf } from '../../sandbox/side-services.ts';
import { SANDBOX_APART_ENV } from '../../sandbox/system-tree.ts';
import { isSessionKeptApart } from '../session-scoped-tool-callback-registry.ts';

/**
 * What the Claude CLI's process gets besides, for the `bwrap` that it finds in the cloud (apps/cloud-runner/src/inner-systems/files.ts): a session that is
 * kept apart gets less than others (sandbox/system-tree.ts), and the commands of a thread work with the thread's own database (MCH-6). And the chat's own folder for
 * what its commands print (CTL-8), and the one with the ports of its servers (sandbox/chat-ports.ts).
 */
export function cliEnvOverrides(sessionId: string, cwd: string, overrides?: Record<string, string>): Record<string, string> | undefined {
  if (!isSandboxForced()) return overrides;
  const folder = engineTempFolder(sessionId);
  const own = folder ? { ...overrides, [ENGINE_TEMP_ENV]: folder } : overrides;
  if (isSessionKeptApart(sessionId)) return { ...own, [SANDBOX_APART_ENV]: '1' };
  const ports = ownChatPorts({ chat: sessionId });
  const ofChat = ports ? { ...own, [SANDBOX_CHAT_PORTS_ENV]: ports } : own;
  return process.env[SANDBOX_SERVICES_ENV] ? { ...ofChat, [SANDBOX_DATABASE_ENV]: databaseOf(cwd, CONFIG_DIR) } : ofChat;
}
