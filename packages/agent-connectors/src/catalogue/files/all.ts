// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './freshdesk.ts'
import app1 from './hubspot.ts'
import app2 from './intercom.ts'
import app3 from './salesforce.ts'
import app4 from './todoist.ts'
import app5 from './zendesk.ts'

export default { "freshdesk": app0, "hubspot": app1, "intercom": app2, "salesforce": app3, "todoist": app4, "zendesk": app5 } as Readonly<Record<string, AppDescription>>
