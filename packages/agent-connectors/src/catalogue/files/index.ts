// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import type { ShownExamples } from '../example.ts'

export const APP_FILES: Readonly<Record<string, () => Promise<{ default: AppDescription }>>> = {
  "asana": () => import('./asana.ts'),
  "calendly": () => import('./calendly.ts'),
  "confluence": () => import('./confluence.ts'),
  "confluence-data-center": () => import('./confluence-data-center.ts'),
  "discord": () => import('./discord.ts'),
  "dynamics": () => import('./dynamics.ts'),
  "freshdesk": () => import('./freshdesk.ts'),
  "github": () => import('./github.ts'),
  "google-workspace": () => import('./google-workspace.ts'),
  "hubspot": () => import('./hubspot.ts'),
  "intercom": () => import('./intercom.ts'),
  "jira": () => import('./jira.ts'),
  "jira-data-center": () => import('./jira-data-center.ts'),
  "linear": () => import('./linear.ts'),
  "salesforce": () => import('./salesforce.ts'),
  "slack": () => import('./slack.ts'),
  "telegram": () => import('./telegram.ts'),
  "todoist": () => import('./todoist.ts'),
  "zendesk": () => import('./zendesk.ts'),
}

export const EXAMPLE_FILES: Readonly<Record<string, () => Promise<{ default: ShownExamples }>>> = {
  "asana": () => import('./asana.examples.ts'),
  "calendly": () => import('./calendly.examples.ts'),
  "confluence": () => import('./confluence.examples.ts'),
  "confluence-data-center": () => import('./confluence-data-center.examples.ts'),
  "discord": () => import('./discord.examples.ts'),
  "dynamics": () => import('./dynamics.examples.ts'),
  "freshdesk": () => import('./freshdesk.examples.ts'),
  "github": () => import('./github.examples.ts'),
  "google-workspace": () => import('./google-workspace.examples.ts'),
  "hubspot": () => import('./hubspot.examples.ts'),
  "intercom": () => import('./intercom.examples.ts'),
  "jira": () => import('./jira.examples.ts'),
  "jira-data-center": () => import('./jira-data-center.examples.ts'),
  "linear": () => import('./linear.examples.ts'),
  "salesforce": () => import('./salesforce.examples.ts'),
  "slack": () => import('./slack.examples.ts'),
  "telegram": () => import('./telegram.examples.ts'),
  "todoist": () => import('./todoist.examples.ts'),
  "zendesk": () => import('./zendesk.examples.ts'),
}
