// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './freshdesk.ts'
import app1 from './hubspot.ts'
import app2 from './todoist.ts'
import app3 from './zendesk.ts'

export default { "freshdesk": app0, "hubspot": app1, "todoist": app2, "zendesk": app3 } as Readonly<Record<string, AppDescription>>
