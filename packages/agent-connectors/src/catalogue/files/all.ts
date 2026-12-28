// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './dynamics.ts'
import app1 from './freshdesk.ts'
import app2 from './hubspot.ts'
import app3 from './intercom.ts'
import app4 from './salesforce.ts'
import app5 from './todoist.ts'
import app6 from './zendesk.ts'

export default { "dynamics": app0, "freshdesk": app1, "hubspot": app2, "intercom": app3, "salesforce": app4, "todoist": app5, "zendesk": app6 } as Readonly<Record<string, AppDescription>>
