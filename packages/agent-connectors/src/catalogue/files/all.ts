// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './confluence.ts'
import app1 from './confluence-data-center.ts'
import app2 from './dynamics.ts'
import app3 from './freshdesk.ts'
import app4 from './google-workspace.ts'
import app5 from './hubspot.ts'
import app6 from './intercom.ts'
import app7 from './jira.ts'
import app8 from './jira-data-center.ts'
import app9 from './salesforce.ts'
import app10 from './todoist.ts'
import app11 from './zendesk.ts'

export default { "confluence": app0, "confluence-data-center": app1, "dynamics": app2, "freshdesk": app3, "google-workspace": app4, "hubspot": app5, "intercom": app6, "jira": app7, "jira-data-center": app8, "salesforce": app9, "todoist": app10, "zendesk": app11 } as Readonly<Record<string, AppDescription>>
