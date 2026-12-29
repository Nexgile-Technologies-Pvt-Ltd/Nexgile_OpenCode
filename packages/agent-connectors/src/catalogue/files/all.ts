// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './confluence.ts'
import app1 from './confluence-data-center.ts'
import app2 from './dynamics.ts'
import app3 from './freshdesk.ts'
import app4 from './github.ts'
import app5 from './google-workspace.ts'
import app6 from './hubspot.ts'
import app7 from './intercom.ts'
import app8 from './jira.ts'
import app9 from './jira-data-center.ts'
import app10 from './linear.ts'
import app11 from './salesforce.ts'
import app12 from './todoist.ts'
import app13 from './zendesk.ts'

export default { "confluence": app0, "confluence-data-center": app1, "dynamics": app2, "freshdesk": app3, "github": app4, "google-workspace": app5, "hubspot": app6, "intercom": app7, "jira": app8, "jira-data-center": app9, "linear": app10, "salesforce": app11, "todoist": app12, "zendesk": app13 } as Readonly<Record<string, AppDescription>>
