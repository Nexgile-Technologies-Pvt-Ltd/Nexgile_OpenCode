/** Whether a question is compared by its words, by what it means, or by both (KBS-1, #1994): one choice for all searches of the project. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { SearchWay } from '@nexgile/agent-spec/schema'
import type { Editing } from '../edit/use-editing'
import { CARD, SECTION_TITLE } from '../layout'
import { comparedBy, compareBy } from './shelf'

const CHOICES = [
  { way: 'both', title: 'studio.documents.how.both', about: 'studio.documents.how.bothAbout' },
  { way: 'words', title: 'studio.documents.how.words', about: 'studio.documents.how.wordsAbout' },
  { way: 'meaning', title: 'studio.documents.how.meaning', about: 'studio.documents.how.meaningAbout' },
] as const satisfies ReadonlyArray<{ way: SearchWay; title: string; about: string }>

export function HowCompared({ model, editing }: { model: PackageModel; editing: Editing | null }) {
  const { t } = useTranslation()
  const id = useId()
  const now = comparedBy(model)
  if (now === null) return null
  const choose = (way: SearchWay) => editing!.run(compareBy(t, model, way), t('studio.documents.did.compared'))
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-compared-by={now}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.documents.how.title')}</h3>
        <p className="text-label-sm text-secondary">{t(now === 'mixed' ? 'studio.documents.how.mixed' : 'studio.documents.how.about')}</p>
      </div>
      <div role="radiogroup" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2">
        {CHOICES.map(({ way, title, about }) => (
          <label key={way} className="flex min-w-0 items-start gap-2">
            <input type="radio" name={`${id}-way`} value={way} checked={now === way} disabled={!editing || editing.isLocked} onChange={() => choose(way)} aria-describedby={`${id}-${way}`} className="mt-1 size-4 shrink-0 accent-[var(--accent-solid)]" data-compare-by={way} />
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">{t(title)}</span>
              <span id={`${id}-${way}`} className="text-label-sm text-secondary">{t(about)}</span>
            </span>
          </label>
        ))}
      </div>
      {now !== 'words' && <p className="text-label-sm text-secondary" data-needs-knowledge="">{t('studio.documents.how.needs')}</p>}
    </section>
  )
}
