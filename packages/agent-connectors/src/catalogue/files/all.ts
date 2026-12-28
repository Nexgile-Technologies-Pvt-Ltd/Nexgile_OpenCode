// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './hubspot.ts'
import app1 from './todoist.ts'
import app2 from './zendesk.ts'

export default { "hubspot": app0, "todoist": app1, "zendesk": app2 } as Readonly<Record<string, AppDescription>>
