// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'

export const APP_FILES: Readonly<Record<string, () => Promise<{ default: AppDescription }>>> = {
  "todoist": () => import('./todoist.ts'),
}
