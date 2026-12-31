/** `areas/<area>/new-parts/<part>`: everything that is known of one part, in whole sentences: for whoever decides whether it goes on. */
import { Fragment, type ReactNode } from 'react'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { GuideLink } from '../../ui/GuideLink.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dayIn } from '../../ui/time.ts'
import { partOf, titleOf, wordsIn } from '../title.ts'
import { type PartNow, titlesOf, triedShort } from '../words.ts'
import type { AllPartsProps } from './AllParts.tsx'
import { Needs } from './Needs.tsx'
import { StateOfPart } from './State.tsx'
import { visible } from '../../ui/outside.ts'

export function OnePart({ part, ...props }: AllPartsProps & { part: PartNow }) {
  const texts = useTexts()
  const { t, language } = texts
  const { area } = props
  const known = partOf(part.name)
  const facts: Array<[string, ReactNode]> = [
    [t('newParts.state'), <StateOfPart {...props} part={part} goesTo={() => document.querySelector<HTMLElement>('main h1')} />],
    ...(part.change ? [[t('newParts.newest'), t('newParts.history.why', { reason: visible(part.change.reason) })] as [string, ReactNode]] : []),
    [t('newParts.needs'), <WhatItNeeds {...props} part={part} />],
    ...(known
      ? ([
          [
            t('newParts.leaves'),
            known.leaves ? (
              <>
                <p className="font-medium">{t(`newParts.leaves.${known.leaves.to}`)}</p>
                <p>{wordsIn(texts, known.leaves.what)}</p>
              </>
            ) : (
              t('newParts.leaves.nothing')
            ),
          ],
          [
            t('newParts.tried'),
            <>
              <p className="mb-1">
                <Pill tone={known.tried.with === 'made_up' ? 'info' : 'good'}>{triedShort(texts, known.tried)}</Pill>
              </p>
              <p>{wordsIn(texts, known.tried.how)}</p>
              <p className="text-secondary">{t('newParts.tried.last', { day: dayIn(language, known.tried.on) })}</p>
            </>,
          ],
          ...(known.beside?.length ? [[t('newParts.beside'), <PartLinks area={area.id} names={known.beside} />]] : []),
          [
            t('newParts.guide'),
            <>
              <GuideLink guide={known.guide}>{t('newParts.guide.open')}</GuideLink> <span className="text-secondary">{t('newParts.guide.english')}</span>
            </>,
          ],
        ] as Array<[string, ReactNode]>)
      : []),
  ]
  return (
    <>
      {known && <p className="mb-4 max-w-prose">{wordsIn(texts, known.does)}</p>}
      <dl className="divide-y divide-subtle rounded-lg border bg-paper text-label">
        {facts.map(([name, value]) => (
          <div key={name} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
            <dt className="text-secondary">{name}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

/** The parts under it, and all else that it asks for, whether it is there or not. */
function WhatItNeeds({ area, part, all }: AllPartsProps & { part: PartNow }) {
  const texts = useTexts()
  const { t } = texts
  const under = partOf(part.name)?.under ?? []
  if (under.length === 0 && part.needs.length === 0) return t('newParts.needs.nothing')
  const isThere = part.needs.every((need) => need.isThere) && part.lacks.length === 0
  return (
    <div className="space-y-1">
      {under.length > 0 && (
        <p>
          {t('newParts.needs.under')} <PartLinks area={area.id} names={under} />
        </p>
      )}
      {part.lacks.length > 0 && <p className="font-medium">{t('newParts.needs.parts', { parts: titlesOf(texts, part.lacks) })}</p>}
      <Needs area={area} part={part} />
      {isThere && <p>{t('newParts.needs.there')}</p>}
      {/* what a part under it needs keeps this one off, too */}
      {part.lacks.map((name) => all.get(name)).map((one) => one && <Fragment key={one.name}>{one.needs.some((need) => need.must && !need.isThere) && <Notice title={titleOf(texts, one.name)}><Needs area={area} part={one} mustOnly /></Notice>}</Fragment>)}
    </div>
  )
}

const PartLinks = ({ area, names }: { area: string; names: readonly string[] }) => {
  const texts = useTexts()
  return names.map((name, index) => (
    <Fragment key={name}>
      {index > 0 && ', '}
      <Link to={areaPath(area, 'new-parts', name)} className="underline underline-offset-2">
        {titleOf(texts, name)}
      </Link>
    </Fragment>
  ))
}
