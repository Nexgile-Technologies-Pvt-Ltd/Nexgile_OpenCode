/** The parts of the Console on the pages for employees speak of the Runtime, which nobody there knows by name. They say the same without it. */
import type { TextKey, Texts } from '../i18n/index.ts'

const HERE: Partial<Record<TextKey, TextKey>> = {
  'documents.unsure': 'work.documents.unsure',
  'memories.mine.notSetUp.more': 'work.memories.mine.notSetUp.more',
  'sending.problem.other': 'work.sending.problem.other',
  'sending.problem.runtimeFull': 'work.sending.problem.runtimeFull',
  'sending.problem.way': 'work.sending.problem.way',
  'paper.page.broken.more': 'work.paper.page.broken.more',
  'quality.problem.broken': 'work.quality.problem.broken',
  'restore.copy.more': 'work.restore.copy.more',
  'runs.budget.grows': 'work.runs.budget.grows',
  'runs.budget.share.company': 'work.runs.budget.share.company',
  'runs.budget.share.unit': 'work.runs.budget.share.unit',
  'runs.story.caseKeptBack': 'work.runs.story.caseKeptBack',
  'runs.story.newer': 'work.runs.story.newer',
  'runs.story.runtime': 'work.runs.story.runtime',
  'shell.again.same': 'work.shell.again.same',
  'shell.away': 'work.shell.away',
  'shell.away.more': 'work.shell.away.more',
  'shell.back': 'work.shell.back',
  'shell.error.badAddress': 'work.shell.error.badAddress',
  'shell.error.diskFull': 'work.shell.error.diskFull',
  'shell.error.onlyLook': 'work.shell.error.onlyLook',
  'shell.error.other': 'work.shell.error.other',
  'shell.error.runtimeFull': 'work.shell.error.runtimeFull',
  'shell.error.tooLarge': 'work.shell.error.tooLarge',
  'shell.error.tooLargeOnTheWay': 'work.shell.error.tooLargeOnTheWay',
  'shell.error.valueLost': 'work.shell.error.valueLost',
  'shell.nothingYet': 'work.shell.nothingYet',
  'shell.pageNotLoaded.away': 'work.shell.pageNotLoaded.away',
  'shell.signOut.unsure': 'work.shell.signOut.unsure',
  'starts.refused.runtimeFull': 'work.starts.refused.runtimeFull',
}

export const textsAtWork = ({ language, t }: Texts): Texts => ({ language, t: (key, values) => t(HERE[key] ?? key, values) })
