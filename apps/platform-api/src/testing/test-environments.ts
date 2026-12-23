/**
 * RUL-8: where the agent of a project may test. The project's `.nexgile/browser.json` names its environments with their
 * kind; one of the kind `production` is never tested, by its name or by its address (`productionEnvironment` of the client).
 *
 * The file is in the checkout, so the project's agent workspace reads it (`specs:testAccountsFile`, #793). The dialog of
 * Run with agent offers what `environmentsAnswer` answers. The agent run reads the file again before each turn
 * (`environmentsInWorkspace`), whatever the person chose or an earlier turn found.
 */
import { TestAccountsFile, type TestAccountsFileAnswer, type TestEnvironment, type TestEnvironments } from '@nexgile/platform-client'
import type { SpecTestAccountsFileRequest } from '@nexgile/shared/specs/test-execution-runner'
import { RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import { REPOSITORY_MOUNT_ROOT } from '../modules/runners/control.ts'

const environmentsOf = (file: Pick<TestAccountsFile, 'environments'>): TestEnvironment[] => file.environments.map((e) => ({ name: e.name, kind: e.kind, url: e.url ?? null, sites: e.sites }))

/** What the dialog offers. */
export function environmentsAnswer(read: Pick<TestAccountsFileAnswer, 'state' | 'file'>): TestEnvironments {
  return read.file ? { read: true, environments: environmentsOf(read.file) } : { read: false, environments: [] }
}

/**
 * The environments of the file as the running workspace has it now. Null from a runner that cannot say (an earlier release
 * does not offer the channel). Throws the runner call's error when it does not answer.
 */
export async function environmentsInWorkspace(calls: Pick<RunnerCallDeps, 'callRunner'>, target: RunnerCallTarget, runnerWorkspaceId: string, call: { service: string; actingFor: { userId: string }; timeoutMs: number }): Promise<TestEnvironment[] | null> {
  const request: SpecTestAccountsFileRequest = { workingDirectory: REPOSITORY_MOUNT_ROOT }
  let raw: unknown
  try {
    raw = await calls.callRunner(target, 'specs:testAccountsFile', [runnerWorkspaceId, request], call)
  } catch (err) {
    if (err instanceof RunnerCallError && err.reason === 'refused') return null
    throw err
  }
  const file = TestAccountsFile.safeParse(raw)
  return file.success ? environmentsOf(file.data) : null
}
