/** On the overview of an area: for which classes of information the area or the organisation asks something, and what. */
import type { Content } from '../pages/kinds.ts'
import { fromOf, OfOrganization } from '../pages/organization.tsx'
import { useTexts } from '../state/console.tsx'
import { needsInWords } from './words.ts'

export function ClassRules({ classes, organization }: Pick<Content, 'classes' | 'organization'>) {
  const texts = useTexts()
  const { t } = texts
  if (classes === null) return null
  const from = fromOf({ organization })
  return (
    <section aria-labelledby="class-rules" data-classes={classes.rules.length}>
      <h3 id="class-rules" className="mt-4 mb-1 font-medium">{t('classes.title')}</h3>
      <p className="mb-2 max-w-3xl text-secondary">{t('classes.rules.about')} {classes.unmarked && t('classes.rules.unmarked', { class: classes.unmarked.name })}</p>
      <dl className="divide-y divide-subtle rounded-lg border bg-paper">
        {classes.rules.map(({ of, ...needs }) => (
          <div key={of.id} data-class={of.id} className="px-4 py-3">
            <dt className="font-medium break-words">{of.name} {from.has(`classes.${of.id}`) && <OfOrganization />}</dt>
            {needsInWords(texts, needs).map((words) => <dd key={words} className="text-secondary break-words">{words}</dd>)}
          </div>
        ))}
      </dl>
    </section>
  )
}
