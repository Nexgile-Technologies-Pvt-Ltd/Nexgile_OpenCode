// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import type { ShownExamples } from '../example.ts'

export const APP_FILES: Readonly<Record<string, () => Promise<{ default: AppDescription }>>> = {
  "asana": () => import('./asana.ts'),
  "clickup": () => import('./clickup.ts'),
  "confluence": () => import('./confluence.ts'),
  "confluence-data-center": () => import('./confluence-data-center.ts'),
  "dynamics": () => import('./dynamics.ts'),
  "freshdesk": () => import('./freshdesk.ts'),
  "github": () => import('./github.ts'),
  "google-workspace": () => import('./google-workspace.ts'),
  "hubspot": () => import('./hubspot.ts'),
  "intercom": () => import('./intercom.ts'),
  "jira": () => import('./jira.ts'),
  "jira-data-center": () => import('./jira-data-center.ts'),
  "linear": () => import('./linear.ts'),
  "microsoft-365": () => import('./microsoft-365.ts'),
  "notion": () => import('./notion.ts'),
  "salesforce": () => import('./salesforce.ts'),
  "todoist": () => import('./todoist.ts'),
  "trello": () => import('./trello.ts'),
  "zendesk": () => import('./zendesk.ts'),
}

export const EXAMPLE_FILES: Readonly<Record<string, () => Promise<{ default: ShownExamples }>>> = {
  "asana": () => import('./asana.examples.ts'),
  "clickup": () => import('./clickup.examples.ts'),
  "confluence": () => import('./confluence.examples.ts'),
  "confluence-data-center": () => import('./confluence-data-center.examples.ts'),
  "dynamics": () => import('./dynamics.examples.ts'),
  "freshdesk": () => import('./freshdesk.examples.ts'),
  "github": () => import('./github.examples.ts'),
  "google-workspace": () => import('./google-workspace.examples.ts'),
  "hubspot": () => import('./hubspot.examples.ts'),
  "intercom": () => import('./intercom.examples.ts'),
  "jira": () => import('./jira.examples.ts'),
  "jira-data-center": () => import('./jira-data-center.examples.ts'),
  "linear": () => import('./linear.examples.ts'),
  "microsoft-365": () => import('./microsoft-365.examples.ts'),
  "notion": () => import('./notion.examples.ts'),
  "salesforce": () => import('./salesforce.examples.ts'),
  "todoist": () => import('./todoist.examples.ts'),
  "trello": () => import('./trello.examples.ts'),
  "zendesk": () => import('./zendesk.examples.ts'),
}
