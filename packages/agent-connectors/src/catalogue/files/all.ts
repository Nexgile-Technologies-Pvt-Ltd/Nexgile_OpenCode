// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './todoist.ts'
import app1 from './zendesk.ts'

export default { "todoist": app0, "zendesk": app1 } as Readonly<Record<string, AppDescription>>
