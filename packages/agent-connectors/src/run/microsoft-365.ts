/** Microsoft 365. Each part of it has a file of its own in ./microsoft. */
import { RUN as calendar } from './microsoft/calendar.ts'
import { RUN as excel } from './microsoft/excel.ts'
import { RUN as cells } from './microsoft/excel-cells.ts'
import { RUN as sheets, SHOWS as sheetsShown } from './microsoft/excel-sheets.ts'
import { RUN as tables, SHOWS as tablesShown } from './microsoft/excel-tables.ts'
import { RUN as files } from './microsoft/files.ts'
import { RUN as lists } from './microsoft/lists.ts'
import { RUN as mail } from './microsoft/mail.ts'
import { RUN as mailCame } from './microsoft/mail-came.ts'
import { RUN as planner } from './microsoft/planner.ts'
import { RUN as talk } from './microsoft/talk.ts'
import { RUN as todo } from './microsoft/todo.ts'
import type { AppFunction } from './index.ts'
import type { AppShows } from './shown.ts'

export const RUN: Readonly<Record<string, AppFunction>> = { ...mail, ...mailCame, ...calendar, ...files, ...excel, ...cells, ...sheets, ...tables, ...lists, ...planner, ...todo, ...talk }

export const SHOWS: AppShows[string] = { ...sheetsShown, ...tablesShown }

/** Every list of SharePoint has columns of its own. */
export { FIELDS } from './microsoft/lists.ts'
