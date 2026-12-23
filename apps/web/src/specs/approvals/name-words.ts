/** The words `approverName` puts around a name (`model.ts`), in the person's language. */
import type { useTranslation } from 'react-i18next'
import type { NameWords } from './model'

/** `nobody`: what stands for somebody whose account is gone. */
export function nameWords(t: ReturnType<typeof useTranslation>['t'], nobody: 'specs.approvals.someone' | 'specs.releases.view.formerPerson' = 'specs.approvals.someone'): NameWords {
  return { someone: t(nobody), guest: (name, domain) => t('specs.guests.nameWithMark', { name, domain }), deputy: (name, person) => t('specs.deputies.nameFor', { name, person }) }
}
