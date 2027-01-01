/** Everything that an agent does in a document of Google Docs: https://developers.google.com/workspace/docs/api/reference/rest */
import type { AppFunction } from '../../index.ts'
import type { Show } from '../../shown.ts'
import * as back from './back.ts'
import * as beside from './beside.ts'
import * as extras from './extras.ts'
import * as files from './files.ts'
import * as pictures from './pictures.ts'
import * as read from './read.ts'
import * as starts from './starts.ts'
import * as tables from './tables.ts'
import * as text from './text.ts'

export const RUN: Readonly<Record<string, AppFunction>> = { ...read.RUN, ...text.RUN, ...tables.RUN, ...extras.RUN, ...pictures.RUN, ...beside.RUN, ...files.RUN, ...back.RUN, ...starts.RUN }
export const SHOW: Readonly<Record<string, Show>> = { ...text.SHOW, ...tables.SHOW, ...extras.SHOW }
