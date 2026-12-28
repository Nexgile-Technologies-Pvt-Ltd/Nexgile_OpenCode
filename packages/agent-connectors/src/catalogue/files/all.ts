// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './dynamics.ts'
import app1 from './freshdesk.ts'
import app2 from './google-workspace.ts'
import app3 from './hubspot.ts'
import app4 from './intercom.ts'
import app5 from './salesforce.ts'
import app6 from './todoist.ts'
import app7 from './zendesk.ts'

export default { "dynamics": app0, "freshdesk": app1, "google-workspace": app2, "hubspot": app3, "intercom": app4, "salesforce": app5, "todoist": app6, "zendesk": app7 } as Readonly<Record<string, AppDescription>>
