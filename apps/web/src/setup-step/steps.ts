/**
 * The steps of a setup that can be handed over (docs/cloud/setup.md), and the settings page each is done on. No React: the
 * route guard, the settings pages and the tests use them.
 */
import type { OrgRole, SetupHandoverStepName } from '@nexgile/platform-client'

/** Where the link of the email leads: `/setup-step#token=…`; the token is in the fragment, which no server sees. */
export const SETUP_STEP_PATH = '/setup-step'

export const STEP_PAGES = { sign_in: 'sso', git: 'git', limits: 'ai' } as const satisfies Record<SetupHandoverStepName, string>

/** The right that a step takes, and the role whose controls the page shows to somebody it was handed to. */
export const STEP_ACTIONS = { sign_in: 'org.sso.manage', git: 'git.installation.manage', limits: 'org.update' } as const satisfies Record<SetupHandoverStepName, string>
export const STEP_ROLES = { sign_in: 'owner', git: 'admin', limits: 'admin' } as const satisfies Record<SetupHandoverStepName, OrgRole>

/** The step of a settings page; null for a page that no step has. */
export function stepOfPage(page: string): SetupHandoverStepName | null {
  for (const step of Object.keys(STEP_PAGES) as SetupHandoverStepName[]) if (STEP_PAGES[step] === page) return step
  return null
}

/** The step whose page is at `path` (`/o/<slug>/settings/<page>`); null elsewhere. */
export function stepOfPath(path: string): SetupHandoverStepName | null {
  const page = /^\/o\/[^/]+\/settings\/([a-z-]+)\/?$/.exec(path)?.[1]
  return page ? stepOfPage(page) : null
}
