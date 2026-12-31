/** An environment, one of its builds and what only its managers read, for the tests of the page (MCH-3). */
import type { EnvironmentBuildDetails, EnvironmentBuildView, EnvironmentProposalView, EnvironmentView } from '@nexgile/platform-client'

export const A = '0198a000-0000-7000-8000-00000000000a'
export const B = '0198a000-0000-7000-8000-00000000000b'

export const build = (over: Partial<EnvironmentBuildView> = {}): EnvironmentBuildView => ({
  number: 14, state: 'good', stopping: false, phase: null, progress: { step: 3, of: 3 }, cause: 'lock_file', causePath: 'apps/shop/package-lock.json', askedBy: null,
  askedAt: '2026-12-31T01:00:00.000Z', startedAt: '2026-12-31T01:00:10.000Z', endedAt: '2026-12-31T01:03:22.000Z', seconds: 192, bytes: 2_254_857_830, resourceClass: 'medium',
  commits: [{ repositoryId: A, branch: 'main', commit: '9f3ab21c0000000000000000000000000000000a' }], usable: true, waitsFor: null, failure: null, ...over,
})
export const environment = (over: Partial<EnvironmentView> = {}): EnvironmentView => ({
  id: A, name: null, repositories: [{ id: A, fullName: 'acme/shop-demo', removed: false }], folder: '', describedBy: 'repository', description: null, resourceClass: 'medium', timeZone: 'Europe/Berlin',
  nightly: true, onChange: true, nextNightAt: null, next: null, latest: build(), used: build(), pin: null, workspaces: 0, createdAt: '2026-12-30T00:00:00.000Z', version: 1, ...over,
})
export const step = (over: Partial<EnvironmentBuildDetails['steps'][number]> = {}): EnvironmentBuildDetails['steps'][number] => ({ kind: 'step', label: 'npm ci', repository: 'acme/shop-demo', folder: '', minutes: 30, state: 'done', exitCode: 0, ms: 112_000, ...over })
export const details = (over: Partial<EnvironmentBuildDetails> = {}): EnvironmentBuildDetails => ({
  message: null, failedStep: null, steps: [step(), step({ kind: 'check', label: 'npm test -- --run smoke', ms: 31_000 })], times: { cloning: 11_000, reading: 40, steps: 112_000, check: 31_000, searching: 5_600, sealing: 400 },
  machineMs: 8_000, reading: null, attempt: 1, ...over,
})

/** One of "Write it for me" (MCH-4) whose second try went well. */
export const proposal = (over: Partial<EnvironmentProposalView> = {}): EnvironmentProposalView => ({
  id: '0198a000-0000-7000-8000-0000000000d1', repository: { id: A, fullName: 'acme/shop-demo', removed: false }, folder: '', resourceClass: 'medium', state: 'proposed', stopping: false, waitsUntil: null,
  environmentId: B, build: null, tries: [
    { number: 1, text: 'steps:\n  - npm ci\ncheck: npm test\n', changed: null, result: 'failed', failure: 'check_failed', message: 'The check ended with exit code 1.', seconds: 41 },
    { number: 2, text: 'steps:\n  - npm ci\n  - npm run generate\ncheck: npm test\n', changed: 'The check needs what "npm run generate" makes, so it runs before it now.', result: 'good', failure: null, message: null, seconds: 58 },
  ],
  text: 'steps:\n  - npm ci\n  - npm run generate\ncheck: npm test\n', reasons: ['The lock file says that npm installs it.'], failure: null, message: null, hosts: [], model: 'deepseek-flash', questions: 2, usd: 0.0123,
  pullRequest: { number: 7, url: 'https://github.example/acme/shop-demo/pull/7', state: 'open' }, addedId: null, askedBy: { userId: B, displayName: 'Olivia Owner' }, askedAt: '2026-12-31T01:00:00.000Z', endedAt: '2026-12-31T01:04:00.000Z', ...over,
})
