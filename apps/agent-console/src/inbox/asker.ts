/** Who wanted that a person looks. */
import type { Texts } from '../i18n/index.ts'
import { nameIn } from '../runs/types.ts'
import { visible } from '../ui/outside.ts'
import { toolName } from './tool-name.ts'
import type { PackageNames } from './words.ts'

/** `action:book-refund`, `rule:who-approves`, `computer:fetch`, `workbench:repair`, `content-check`, `calculation-check`, `documents-check`, `reading-check`, `letter-check`, `papers-check`, `day-check`, `received-check`, `time-check`, `no-reply-check`, `passed-on-check`, `language-check`, `danger-check`, `address-check`, `phone-check`, `reach-check`, `unanswered-check`, `one-of-several-check`, `promise-check`, `speaks-for-check`, `claim-check`, `state-check`, `answered-check`, `taken-back-check`, `changed-back-check`, `reads-alike-check`, `company-check`, `said-no`, `system-check`: who wanted that a person looks. */
export function askerOf({ t }: Texts, askedBy: string, names: Pick<PackageNames, 'tools' | 'rules'>): string {
  if (askedBy === 'content-check') return t('inbox.why.content')
  if (askedBy === 'documents-check') return t('inbox.why.documents')
  if (askedBy === 'taken-back-check') return t('inbox.why.takenBack')
  if (askedBy === 'changed-back-check') return t('inbox.why.changedBack')
  if (askedBy === 'reads-alike-check') return t('inbox.why.readsAlike')
  if (askedBy === 'calculation-check') return t('inbox.why.calculated')
  if (askedBy === 'reading-check') return t('inbox.why.reading')
  if (askedBy === 'answered-check') return t('inbox.why.answered')
  if (askedBy === 'letter-check') return t('inbox.why.letter')
  if (askedBy === 'language-check') return t('inbox.why.language')
  if (askedBy === 'danger-check') return t('inbox.why.danger')
  if (askedBy === 'died-check') return t('inbox.why.died')
  if (askedBy === 'days-check') return t('inbox.why.days')
  if (askedBy === 'address-check') return t('inbox.why.address')
  if (askedBy === 'phone-check') return t('inbox.why.phone')
  if (askedBy === 'one-of-several-check') return t('inbox.why.several')
  if (askedBy === 'papers-check') return t('inbox.why.papers')
  if (askedBy === 'promise-check') return t('inbox.why.promised')
  if (askedBy === 'speaks-for-check') return t('inbox.why.speaksFor')
  if (askedBy === 'reach-check') return t('inbox.why.reach')
  if (askedBy === 'claim-check') return t('inbox.why.claim')
  if (askedBy === 'state-check') return t('inbox.why.state')
  if (askedBy === 'unanswered-check') return t('inbox.why.unanswered')
  if (askedBy === 'day-check') return t('inbox.why.terms')
  if (askedBy === 'received-check') return t('inbox.why.came')
  if (askedBy === 'time-check') return t('inbox.why.time')
  if (askedBy === 'no-reply-check') return t('inbox.why.nobody')
  if (askedBy === 'passed-on-check') return t('inbox.why.toColleague')
  if (askedBy === 'company-check') return t('inbox.why.company')
  if (askedBy === 'said-no') return t('inbox.why.saidNo')
  if (askedBy === 'many-messages') return t('inbox.why.manyMessages')
  if (askedBy === 'came-back') return t('inbox.why.cameBack')
  if (askedBy === 'test-check') return t('inbox.why.realPeople')
  if (askedBy === 'system-check') return t('inbox.why.system')
  const [kind = '', id = ''] = askedBy.split(/:(.*)/s)
  if (kind === 'computer') return t('inbox.why.computer')
  if (kind === 'workbench') return t('inbox.why.workbench')
  if (kind === 'action') return t('inbox.why.action', { action: toolName(names, 'action', id) })
  return t('inbox.why.rule', { rule: visible(nameIn(names.rules, id || kind)?.title ?? (id || kind)) })
}
