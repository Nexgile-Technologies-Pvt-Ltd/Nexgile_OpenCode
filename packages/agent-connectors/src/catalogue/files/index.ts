// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import type { ShownExamples } from '../example.ts'

export const APP_FILES: Readonly<Record<string, () => Promise<{ default: AppDescription }>>> = {
  "freshdesk": () => import('./freshdesk.ts'),
  "hubspot": () => import('./hubspot.ts'),
  "intercom": () => import('./intercom.ts'),
  "salesforce": () => import('./salesforce.ts'),
  "todoist": () => import('./todoist.ts'),
  "zendesk": () => import('./zendesk.ts'),
}

export const EXAMPLE_FILES: Readonly<Record<string, () => Promise<{ default: ShownExamples }>>> = {
  "freshdesk": () => import('./freshdesk.examples.ts'),
  "hubspot": () => import('./hubspot.examples.ts'),
  "intercom": () => import('./intercom.examples.ts'),
  "salesforce": () => import('./salesforce.examples.ts'),
  "todoist": () => import('./todoist.examples.ts'),
  "zendesk": () => import('./zendesk.examples.ts'),
}
