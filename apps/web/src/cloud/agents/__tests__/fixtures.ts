/** Workspaces and installations as PLT-07 and PLT-05 answer them, for WEB-04's unit tests. */
import type { GitInstallation, Workspace } from '@nexgile/platform-client'
import { IDS } from '../../../shell/__tests__/fake-fetch'

let next = 0

/** A uuid-shaped id unique within the test run. */
export function testId(): string {
  next += 1
  return `00000000-0000-4000-8000-${next.toString(16).padStart(12, '0')}`
}

/** What was asked for is what the state is or is becoming, unless the test says otherwise. */
export function workspace(overrides: Partial<Workspace> = {}): Workspace {
  const state = overrides.state ?? 'stopped'
  const atRest = state === 'stopping' || state === 'stopped' || state === 'failed'
  return {
    id: testId(),
    name: 'hello-world',
    kind: 'interactive',
    state,
    stateReason: null,
    desiredState: state === 'deleting' || state === 'deleted' ? 'deleted' : atRest ? 'stopped' : 'running',
    stateChangedAt: '2026-11-30T10:00:00.000Z',
    resourceClass: 'small',
    idleStopMinutes: 30,
    timeZone: 'UTC',
    owner: { userId: IDS.user, displayName: 'Owner', left: false },
    repositories: [{ id: testId(), fullName: 'acme-dev/hello-world', removed: false }],
    lastActiveAt: '2026-11-30T10:00:00.000Z',
    createdAt: '2026-11-30T09:00:00.000Z',
    myAccess: 'owner',
    ...overrides,
  }
}

/** TIM-4: started while all are busy: it waits in line, and still is as it was. */
export function inLine(overrides: Partial<Workspace> = {}, place = 2): Workspace {
  return workspace({ line: { id: testId(), place, waiting: Math.max(place, 3), aboutSeconds: 360 }, ...overrides })
}

export function installation(overrides: Partial<GitInstallation> = {}): GitInstallation {
  return {
    id: testId(),
    provider: 'github',
    accountLogin: 'acme-dev',
    accountType: 'Organization',
    repositorySelection: 'selected',
    suspended: false,
    createdAt: '2026-11-30T09:00:00.000Z',
    connection: null,
    ...overrides,
  }
}
