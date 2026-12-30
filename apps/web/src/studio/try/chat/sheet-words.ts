/** The words of `@nexgile/agent-picture/sheets` in Studio. */
import type { TFunction } from 'i18next'
import type { SheetWords } from '@nexgile/agent-picture/sheets'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime } from '../../../format'

export const sheetWords = (t: TFunction, language: string): SheetWords => ({
  language, yes: t('studio.try.table.yes'), no: t('studio.try.table.no'), nothing: t('studio.try.table.empty'), text: written, moment: (at) => formatDateTime(at),
  week: (week, year) => t('studio.try.table.week', { week, year }), quarter: (quarter) => t('studio.try.table.quarter', { quarter }),
  say: (name, values) => t(`studio.try.sheet.${name}`, values),
})
