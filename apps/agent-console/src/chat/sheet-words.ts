/** The words of `@nexgile/agent-picture/sheets` in the language of the person. */
import type { SheetSentence, SheetWords } from '@nexgile/agent-picture/sheets'
import type { Texts } from '../i18n/index.ts'
import { tagOf } from '../runs/lengths.ts'
import { visible } from '../ui/outside.ts'

/** `moment`: how the page writes a time. */
export function sheetWords({ t, language }: Texts, moment: (at: string) => string): SheetWords {
  return {
    language: tagOf(language), yes: t('figures.yes'), no: t('figures.no'), nothing: t('figures.empty'), text: visible, moment,
    week: (week, year) => t('figures.week', { week, year }), quarter: (quarter) => t('figures.quarter', { quarter }),
    say: (name: SheetSentence, values) => t(`sheet.${name}`, values),
  }
}
