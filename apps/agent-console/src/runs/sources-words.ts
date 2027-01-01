/** The words of the table that says which sources an answer comes from, below an answer in a chat and on the page of a run. */
import type { SourcesWords } from '@nexgile/ui/figures'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { lengthIn, tagOf } from './lengths.ts'

export const sourcesWords = ({ t, language }: Texts): SourcesWords => ({
  language: tagOf(language), source: t('figures.how.sources.source'), askedFor: t('figures.how.sources.askedFor'), rows: t('figures.how.sources.rows'), rowsOf: (count) => t('figures.how.sources.rowsOf', { count }),
  read: t('figures.how.sources.read'), time: t('figures.how.sources.time'), statement: t('figures.how.sources.statement'), statementOf: (source) => t('figures.how.sources.statementOf', { source }), values: t('figures.how.values'),
  here: t('figures.how.sources.here'), together: t('figures.how.sources.together'), text: visible, length: (ms) => lengthIn(language, ms),
  ofKeys: (title, count, source) => t('figures.how.sources.ofKeys', { title, count, source }), notAsked: (title, source) => t('figures.how.sources.notAsked', { title, source }),
})
