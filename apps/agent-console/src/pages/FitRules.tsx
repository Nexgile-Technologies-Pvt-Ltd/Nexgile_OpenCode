/** What agents speak about, and texts without sense (GRD-5): the rules of the area and of the organisation, as the page and each package show them. */
import { inWords } from '../i18n/in-words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'
import type { Content, Rule } from './kinds.ts'
import { fromOf, OfOrganization } from './organization.tsx'

export type TopicList = Content['onlyTopics'][number]
export type Sense = NonNullable<Content['sense']>
type Then = Sense['then']

export const FIT_WORDS = { note: 'content.fit.note', say: 'content.fit.say', ask_again: 'content.fit.ask_again', refuse: 'content.fit.refuse' } as const satisfies Record<Then, TextKey>
export const FIT_LOOKS: Record<Then, Rule> = { note: 'note', say: 'ask', ask_again: 'ask', refuse: 'refuse' }

export const percentIn = ({ language }: Pick<Texts, 'language'>, part: string): string => new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'percent', maximumFractionDigits: 0 }).format(Number(part))
/** One text for everybody, or one for each language with its name. */
export function saysIn({ t, language }: Texts, says: Sense['says']): string[] {
  const texts = Object.entries(says ?? {}).map(([of, text]) => [of, visible(text)] as const)
  const names = new Intl.DisplayNames(language, { type: 'language' })
  return texts.map(([of, text]) => (texts.length === 1 ? t('content.fit.says', { text }) : t('content.fit.saysIn', { language: of === 'any' ? t('content.fit.any') : (names.of(of) ?? of), text })))
}
/** How a list is held, one sentence for each choice that somebody made. */
export const heldAs = ({ t }: Texts, { sure, several, away }: TopicList): string[] => [t(`content.onlyTopics.sure.${sure}`), t(`content.onlyTopics.several.${several}`), t(`content.onlyTopics.away.${away}`)]

export function FitRules({ onlyTopics, sense, topicsBy, organization }: Pick<Content, 'onlyTopics' | 'sense' | 'topicsBy' | 'organization'>) {
  const texts = useTexts()
  const { t } = texts
  const from = fromOf({ organization })
  if (onlyTopics.length === 0 && sense === null) return null
  return (
    <>
      {onlyTopics.length > 0 && (
        <section aria-labelledby="only-topics" data-only-topics={onlyTopics.length}>
          <h3 id="only-topics" className="mt-4 mb-1 font-medium">
            {t('content.onlyTopics')}
          </h3>
          <p className="mb-2 max-w-3xl text-secondary">
            {t('content.onlyTopics.about')} {onlyTopics.length > 1 && t('content.onlyTopics.each')} {t(`content.onlyTopics.by.${topicsBy ?? 'nobody'}`)}
          </p>
          <div className="space-y-3">
            {onlyTopics.map((list, index) => (
              <dl key={index} className="divide-y divide-subtle rounded-lg border bg-paper">
                {list.topics.map(({ name, about, examples }) => (
                  <div key={name} className="px-4 py-3">
                    <dt className="font-medium break-words">{visible(name)}</dt>
                    <dd className="text-secondary break-words">{visible(about)}</dd>
                    {examples.length > 0 && <dd className="text-label text-secondary break-words">{examples.map((one) => t('content.onlyTopics.example', { text: visible(one) })).join(' ')}</dd>}
                  </div>
                ))}
                <div className="px-4 py-3">
                  <dt className="font-medium break-words">
                    {t('content.onlyTopics.else')} {from.has(`onlyTopics.${index}`) && <OfOrganization />}
                  </dt>
                  <dd className="text-secondary">{inWords(t, FIT_WORDS, list.then)}</dd>
                  {[...saysIn(texts, list.says), ...heldAs(texts, list)].map((words) => (
                    <dd key={words} className="text-secondary break-words">
                      {words}
                    </dd>
                  ))}
                </div>
              </dl>
            ))}
          </div>
        </section>
      )}
      {sense && (
        <section aria-labelledby="without-sense" data-sense={sense.then}>
          <h3 id="without-sense" className="mt-4 mb-1 font-medium">
            {t('content.sense')} {from.has('sense') && <OfOrganization />}
          </h3>
          <p className="max-w-3xl text-secondary">
            {t('content.sense.about', { least: percentIn(texts, sense.least) })} {inWords(t, FIT_WORDS, sense.then)}
          </p>
          {saysIn(texts, sense.says).map((words) => (
            <p key={words} className="max-w-3xl text-secondary break-words">
              {words}
            </p>
          ))}
        </section>
      )}
    </>
  )
}
