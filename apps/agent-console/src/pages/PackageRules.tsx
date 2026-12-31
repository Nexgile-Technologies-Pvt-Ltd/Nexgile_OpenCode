/** What packages ask of the texts of their own runs, beyond what holds in the area for everybody (SAF-1): `content_rules` in the head of a package. */
import { useId } from 'react'
import type { TextKey, Texts } from '../i18n/index.ts'
import { RulesInWords } from '../rules/pages/JudgedRules.tsx'
import { nameOfAny } from '../rules/names.ts'
import { useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { FIT_LOOKS, FIT_WORDS, heldAs, percentIn, saysIn } from './FitRules.tsx'
import type { AreaOfMe } from './index.ts'
import { type Content, kindsInWords, type Place, type Rule } from './kinds.ts'

type OfPackage = NonNullable<Content['packages']>[number]

interface Line {
  what: string
  /** A sentence more, such as what belongs to a subject. */
  about?: string
  /** Null: only what comes to an agent. */
  places: readonly Place[] | null
  then: TextKey
  look: Rule
}

const LOOKS: Record<Rule, string> = { refuse: 'bg-destructive-tint text-destructive', hide: 'bg-destructive-tint text-destructive', ask: 'bg-info-tint text-info', note: 'bg-fill-selected', let_through: 'text-secondary' }

const listOf = ({ language }: Texts, words: readonly string[]): string => new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(words)

/** Each thing that the package asks for, in the words that the rest of the page has for it. */
export function linesOfPackage(texts: Texts, { data, hiddenAs, own, topics, harm, ordersWait, onlyTopics, sense, severity }: OfPackage, everywhere: readonly Place[]): Line[] {
  const { t } = texts
  return [
    ...data.map(({ kinds, places, then }): Line => ({ what: kindsInWords(texts, kinds, true), places, then: `content.rule.${then}`, look: then })),
    ...(['date', 'link'] as const).flatMap((kind): Line[] => (hiddenAs[kind] === null ? [] : [{ what: t(`content.hiddenAs.${kind}`), places: ['to_model'], then: `content.hiddenAs.${kind}.${hiddenAs[kind]}` as TextKey, look: 'ask' }])),
    ...own.map(({ name, places, then }): Line => ({ what: visible(name), about: t('content.packages.own'), places, then: `content.rule.${then}`, look: then })),
    ...topics.map(({ name, about, places, then }): Line => ({ what: visible(name), about: visible(about), places, then: then === 'approval' ? 'content.marked.approval' : `content.rule.${then}`, look: then === 'approval' ? 'ask' : then })),
    ...harm.map(({ kinds, level, places, then }): Line => {
      const what = listOf(texts, kinds.map((kind) => t(`content.harm.${kind}`)))
      return { what: level === 'low' ? what : t('content.packages.from', { what, level: t(`content.harm.level.${level}`) }), places, then: `content.rule.${then}`, look: then }
    }),
    ...(ordersWait ? [{ what: t('content.packages.orders'), places: everywhere, then: 'content.marked.approval', look: 'ask' } as const] : []),
    ...onlyTopics.map((list): Line => ({
      what: t('content.packages.onlyTopics', { topics: listOf(texts, list.topics.map(({ name }) => visible(name))) }), about: [...heldAs(texts, list), ...saysIn(texts, list.says)].join(' '), places: null, then: FIT_WORDS[list.then], look: FIT_LOOKS[list.then],
    })),
    ...(sense ? [{ what: t('content.sense.about', { least: percentIn(texts, sense.least) }), about: saysIn(texts, sense.says).join(' '), places: null, then: FIT_WORDS[sense.then], look: FIT_LOOKS[sense.then] }] : []),
    ...severity.then.map(({ severity: one, then }): Line => ({ what: t('content.packages.severity', { severity: t(`severity.${one}`) }), places: everywhere, then: then === 'warn' ? 'rules.then.warn' : `content.rule.${then}`, look: then === 'warn' ? 'note' : then })),
    ...severity.of.map(({ what, severity: one }): Line => ({ what: t('content.packages.counts', { what: nameOfAny(texts, what) }), places: everywhere, then: `severity.${one}`, look: one === 'critical' || one === 'high' ? 'refuse' : 'note' })),
  ]
}

export function PackageRules({ area, packages, places }: Pick<Content, 'packages' | 'places'> & { area: AreaOfMe }) {
  const { t } = useTexts()
  if (packages?.length === 0) return null
  const everywhere = Object.keys(places) as Place[]
  return (
    <section aria-labelledby="package-rules" className="mt-4">
      <h3 id="package-rules" className="mb-1 font-medium">
        {t('content.packages')}
      </h3>
      {packages === null ? (
        <p className="text-secondary">{t('content.packages.unknown')}</p>
      ) : (
        <>
          <p className="mb-2 text-secondary">{t('content.packages.about')}</p>
          <ul className="space-y-3">
            {packages.map((one) => (
              <RulesOfPackage key={one.name} {...one} area={area} everywhere={everywhere} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function RulesOfPackage({ area, everywhere, ...of }: OfPackage & { area: AreaOfMe; everywhere: readonly Place[] }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  return (
    <li>
      <section aria-labelledby={id} className="rounded-lg border bg-paper">
        <h4 id={id} className="px-4 pt-3 pb-2 font-medium break-words">
          {t('content.packages.one', { title: visible(of.title), version: visible(of.version) })}
        </h4>
        {of.waits !== null && (
          <div className="px-4 pb-3">
            <Notice kind="bad" title={t('content.packages.waits')}>
              <p>{t(`content.notPossible.${of.waits}`)}</p>
            </Notice>
          </div>
        )}
        <dl className="@container divide-y divide-subtle border-t border-subtle empty:hidden">
          {linesOfPackage(texts, of, everywhere).map(({ what, about, places, then, look }, index) => (
            <div key={index} className="grid gap-x-4 gap-y-1 px-4 py-2 @2xl:grid-cols-[minmax(0,1fr)_13rem_13rem]">
              <dt className="min-w-0 break-words">
                {what}
                {about && <span className="block text-label text-secondary">{about}</span>}
              </dt>
              <dd className="text-secondary">{places === null ? t('content.packages.toAgent') : places.length === everywhere.length ? t('content.allTexts') : listOf(texts, places.map((place) => t(`content.at.${place}`)))}</dd>
              <dd>
                <span className={`inline-block rounded-md px-2 py-0.5 text-label font-medium ${LOOKS[look]}`}>{t(then)}</span>
              </dd>
            </div>
          ))}
        </dl>
        {of.judged.questions.length + of.judged.own.length > 0 && (
          <div className="border-t border-subtle px-4 py-3">
            <p className="mb-2 text-secondary">{t('content.packages.judged')}</p>
            <RulesInWords area={area} judged={of.judged} name={of.name} />
          </div>
        )}
      </section>
    </li>
  )
}
