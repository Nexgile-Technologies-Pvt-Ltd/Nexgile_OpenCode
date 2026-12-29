// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { AppDescription } from '../../schema/index.ts'
import app0 from './asana.ts'
import app1 from './confluence.ts'
import app2 from './confluence-data-center.ts'
import app3 from './dynamics.ts'
import app4 from './freshdesk.ts'
import app5 from './github.ts'
import app6 from './google-workspace.ts'
import app7 from './hubspot.ts'
import app8 from './intercom.ts'
import app9 from './jira.ts'
import app10 from './jira-data-center.ts'
import app11 from './linear.ts'
import app12 from './salesforce.ts'
import app13 from './todoist.ts'
import app14 from './zendesk.ts'

export default { "asana": app0, "confluence": app1, "confluence-data-center": app2, "dynamics": app3, "freshdesk": app4, "github": app5, "google-workspace": app6, "hubspot": app7, "intercom": app8, "jira": app9, "jira-data-center": app10, "linear": app11, "salesforce": app12, "todoist": app13, "zendesk": app14 } as Readonly<Record<string, AppDescription>>
