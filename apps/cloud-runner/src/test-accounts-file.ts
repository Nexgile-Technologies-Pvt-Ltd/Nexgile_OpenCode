/**
 * `specs:testAccountsFile` (#793, ADR 0016 option (c)): the project's Test accounts settings show a project admin what
 * the agent workspace's `.nexgile/browser.json` allows before they approve it. Only platform-api's `specs-agent`
 * service calls it (`callers: 'platform'` in RUN-10's table), on a project's agent workspace, which nobody connects to.
 *
 * - `(workspaceId, { workingDirectory })`: the checkouts folder a test run's session works in (the runner's override
 *   refuses any folder outside it, as for `specs:runTestExecution`). The file is the one the test agent's browser
 *   reads: `cloudBrowserProjectFolder` over that folder, as `projectFolderOf` finds it for a session there.
 * - The answer (`SpecTestAccountsFile`) is the file as Settings > Browser describes it, with its path inside its
 *   repository instead of the runner's folders, and the digest an approval is bound to: the same sha256 the runner
 *   compares at each turn. Names and where each value comes from, never a value: an entry that is not a valid ref is
 *   not echoed (it may be a password written by mistake). The runner's own approvals (config.json) are not part of it.
 *
 * Logs carry the result and the file's repository path, never its content.
 */
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { describeBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { checkSpecTestAccountsFileRequest, specTestAccountsFileOf, type SpecTestAccountsFile } from '@nexgile/shared/specs/test-execution-runner'
import type { RpcServer } from '@nexgile/server-core/transport'
import { cloudBrowserProjectFolder, projectFileInRepository, type BrowserSettingsCheckout } from './browser-settings.ts'
import { logEvent } from './log.ts'

export interface TestAccountsFileOptions {
  /** The connected repositories' checkouts (default: none). */
  checkouts?: () => BrowserSettingsCheckout[]
}

/** The described file of `folder` (the test agent's working folder) for platform-api. */
export function testAccountsFileOf(workspaceRootPath: string, workingDirectory: string, checkouts: BrowserSettingsCheckout[]): SpecTestAccountsFile {
  const root = resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory })
  const folder = cloudBrowserProjectFolder(root, checkouts)
  const where = projectFileInRepository(folder, checkouts)
  return specTestAccountsFileOf(describeBrowserProjectFile(folder), where)
}

export function registerTestAccountsFileHandler(server: RpcServer, options: TestAccountsFileOptions = {}): void {
  const checkouts = options.checkouts ?? (() => [])
  server.handle(RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE, async (_ctx, workspaceId: unknown, request: unknown): Promise<SpecTestAccountsFile> => {
    const { workingDirectory } = checkSpecTestAccountsFileRequest(request)
    const workspace = typeof workspaceId === 'string' && workspaceId ? getWorkspaceByNameOrId(workspaceId) : null
    if (!workspace) throw new Error('Workspace not found')
    const answer = testAccountsFileOf(workspace.rootPath, workingDirectory, checkouts())
    logEvent('browser.test_accounts_file', {
      result: answer.exists ? (answer.digest ? 'read' : 'allows_nothing') : 'none',
      repository: answer.repository,
      path: answer.path.length <= 200 ? answer.path : null,
      environments: answer.environments.length,
    })
    return answer
  })
}
