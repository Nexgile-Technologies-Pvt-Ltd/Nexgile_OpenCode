// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import type { ShownExamples } from '../example.ts'

export const APP_FILES: Readonly<Record<string, () => Promise<{ default: AppDescription }>>> = {
  "hubspot": () => import('./hubspot.ts'),
  "todoist": () => import('./todoist.ts'),
  "zendesk": () => import('./zendesk.ts'),
}

export const EXAMPLE_FILES: Readonly<Record<string, () => Promise<{ default: ShownExamples }>>> = {
  "hubspot": () => import('./hubspot.examples.ts'),
  "todoist": () => import('./todoist.examples.ts'),
  "zendesk": () => import('./zendesk.examples.ts'),
}
