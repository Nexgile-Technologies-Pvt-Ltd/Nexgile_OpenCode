// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './dynamics.ts'
import app1 from './freshdesk.ts'
import app2 from './google-workspace.ts'
import app3 from './hubspot.ts'
import app4 from './intercom.ts'
import app5 from './jira.ts'
import app6 from './jira-data-center.ts'
import app7 from './salesforce.ts'
import app8 from './todoist.ts'
import app9 from './zendesk.ts'

export default { "dynamics": app0, "freshdesk": app1, "google-workspace": app2, "hubspot": app3, "intercom": app4, "jira": app5, "jira-data-center": app6, "salesforce": app7, "todoist": app8, "zendesk": app9 } as Readonly<Record<string, AppDescription>>
