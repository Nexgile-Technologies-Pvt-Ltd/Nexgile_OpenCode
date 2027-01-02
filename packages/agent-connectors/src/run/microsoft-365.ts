/** Microsoft 365. Each part of it has a file of its own in ./microsoft. */
import { RUN as calendar } from './microsoft/calendar.ts'
import { RUN as excel } from './microsoft/excel.ts'
import { RUN as cells } from './microsoft/excel-cells.ts'
import { RUN as books } from './microsoft/excel-books.ts'
import { RUN as charts, SHOW as chartsShown } from './microsoft/excel-charts.ts'
import { RUN as sheets, SHOW as sheetsShown } from './microsoft/excel-sheets.ts'
import { RUN as excelStarts } from './microsoft/excel-starts.ts'
import { RUN as tables, SHOW as tablesShown } from './microsoft/excel-tables.ts'
import { RUN as fileCare, SHOW as fileCareShown } from './microsoft/file-care.ts'
import { RUN as files } from './microsoft/files.ts'
import { RUN as filesCame } from './microsoft/files-came.ts'
import { RUN as listCare, SHOW as listCareShown } from './microsoft/list-care.ts'
import { RUN as lists } from './microsoft/lists.ts'
import { RUN as mail } from './microsoft/mail.ts'
import { RUN as mailCame } from './microsoft/mail-came.ts'
import { RUN as mailCare, SHOW as mailCareShown } from './microsoft/mail-care.ts'
import { RUN as meetings } from './microsoft/meetings.ts'
import { RUN as pages, SHOW as pagesShown } from './microsoft/pages.ts'
import { RUN as planner } from './microsoft/planner.ts'
import { RUN as rights, SHOW as rightsShown } from './microsoft/rights.ts'
import { RUN as sites, SHOW as sitesShown } from './microsoft/sites.ts'
import { RUN as talk } from './microsoft/talk.ts'
import { RUN as talkCame } from './microsoft/talk-came.ts'
import { RUN as talkRead } from './microsoft/talk-read.ts'
import { RUN as talkWrite, SHOWS as talkShown } from './microsoft/talk-write.ts'
import { RUN as teams, SHOWS as teamsShown } from './microsoft/teams.ts'
import { RUN as todo } from './microsoft/todo.ts'
import type { AppFunction } from './index.ts'
import type { AppShows } from './shown.ts'

export const RUN: Readonly<Record<string, AppFunction>> = {
  ...mail, ...mailCare, ...mailCame, ...calendar, ...sites, ...pages, ...files, ...fileCare, ...filesCame, ...rights, ...excel, ...cells, ...sheets, ...tables, ...charts, ...books, ...excelStarts, ...lists, ...listCare, ...planner, ...todo,
  ...talk, ...talkRead, ...talkWrite, ...talkCame, ...teams, ...meetings,
}

export { APPOINTMENTS } from './microsoft/calendar.ts'
export { ANSWERED, CAME_BACK } from './microsoft/mail.ts'
export const SHOW: AppShows[string] = { ...sheetsShown, ...tablesShown, ...chartsShown, ...talkShown, ...teamsShown, ...sitesShown, ...pagesShown, ...fileCareShown, ...rightsShown, ...listCareShown, ...mailCareShown }

/** Every list of SharePoint has columns of its own. */
export { FIELDS } from './microsoft/lists.ts'
