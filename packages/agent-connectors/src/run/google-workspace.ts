/** Google Workspace: what its services need beside one request. One file for each of them, and what each says about once and twice. */
import * as calendar from './google/calendar.ts'
import * as docs from './google/docs/index.ts'
import * as drive from './google/drive.ts'
import * as mail from './google/mail.ts'
import * as people from './google/people.ts'
import * as sheets from './google/sheets.ts'
import * as tasks from './google/tasks.ts'
import * as templates from './google/templates.ts'
import type { AppFunction } from './index.ts'
import type { AppShows } from './shown.ts'

export const RUN: Readonly<Record<string, AppFunction>> = { ...mail.RUN, ...calendar.RUN, ...people.RUN, ...drive.RUN, ...sheets.RUN, ...templates.RUN, ...docs.RUN, ...tasks.RUN }
export { APPOINTMENTS } from './google/calendar.ts'
export { ANSWERED, CAME_BACK } from './google/mail.ts'
export const SHOW: AppShows[string] = { ...docs.SHOW, ...tasks.SHOW }
