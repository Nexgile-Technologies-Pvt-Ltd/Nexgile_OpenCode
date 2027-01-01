/** Which of several knowledge bases that are searched as one were asked for a question, why, and what each of them gave (KNW-8). */
import { type ReactNode, useId, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { basePath } from '../address.ts'
import { scoreText } from '../score.ts'
import { msText } from '../testing.ts'
import { askedText, type BaseAsked, type BaseInGroups, saidOf, type SearchedAsOne, toneOf, whyThese } from '../together.ts'

/** So many bases that were not asked are named before somebody wants to see them all. */
const FIRST_NAMES = 12
const FIRST_ROWS = 25

/** The bases by how well they fit the question, in one look, and what each of them gave. */
export function ChosenBases({ area, bases, found: { chosen, bases: all } }: { area: string; bases: readonly BaseInGroups[]; found: SearchedAsOne }) {
  const texts = useTexts()
  const { t, language } = texts
  const [isAll, setAll] = useState(false)
  const byName = (some: BaseAsked[]): BaseAsked[] => (some.every(({ score }) => score === null) ? some.sort((a, b) => a.title.localeCompare(b.title, language)) : some)
  const asked = byName(all.filter(({ was }) => was === 'asked'))
  const others = byName(all.filter(({ was }) => was !== 'asked'))
  return (
    <div className="mt-3 space-y-2">
      <Names label={t('bases.together.asked')} bases={asked} />
      <Names label={t('bases.together.left')} bases={isAll ? others : others.slice(0, FIRST_NAMES)}>
        {others.length > FIRST_NAMES && (
          <button type="button" aria-expanded={isAll} onClick={() => setAll(!isAll)} className="min-h-6 font-medium underline underline-offset-2 pointer-coarse:min-h-11">
            {isAll ? t('bases.test.less') : t('bases.together.others', { count: others.length - FIRST_NAMES })}
          </button>
        )}
      </Names>
      <p className="text-label text-secondary">{asked.length === 0 ? t('bases.together.noneAsked') : whyThese(texts, chosen)}</p>
      <details className="text-label">
        <summary className="min-h-6 cursor-pointer font-medium pointer-coarse:min-h-11 pointer-coarse:py-3">{t('bases.together.each')}</summary>
        <EachBase area={area} bases={bases} all={all} />
      </details>
    </div>
  )
}

function Names({ label, bases, children }: { label: string; bases: readonly BaseAsked[]; children?: ReactNode }) {
  const texts = useTexts()
  const id = useId()
  if (bases.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 text-label">
      <span id={id} className="font-semibold">
        {label}
      </span>
      <ul aria-labelledby={id} className="contents">
        {bases.map((base) => (
          <li key={base.id} className="max-w-full">
            <Pill tone={toneOf(base)}>{askedText(texts, base)}</Pill>
          </li>
        ))}
      </ul>
      {children}
    </div>
  )
}

function EachBase({ area, bases, all }: { area: string; bases: readonly BaseInGroups[]; all: readonly BaseAsked[] }) {
  const texts = useTexts()
  const { t } = texts
  const [isAll, setAll] = useOpened('each base', false)
  const repaired = new Set(bases.filter(({ maySet }) => maySet).map(({ id }) => id))
  const isScored = all.some(({ score }) => score !== null)
  return (
    <div className="mt-2">
      <Table
        label={t('bases.together.each')}
        columns={[{ id: 'base', name: t('bases.column.name') }, ...(isScored ? [{ id: 'fits', name: t('bases.together.fits') }] : []), { id: 'gave', name: t('bases.together.gave') }, { id: 'time', name: t('bases.together.time') }]}
      >
        {(isAll ? all : all.slice(0, FIRST_ROWS)).map((base) => {
          const said = saidOf(texts, base)
          return (
            <Row key={base.id} data-asked={base.id}>
              <RowName>
                <Link to={basePath(area, base.id)} className="font-medium underline-offset-2 hover:underline">
                  <bdi>{visible(base.title)}</bdi>
                </Link>
                {said.map((one) => (
                  <span key={one} className="block text-secondary">
                    {one}
                  </span>
                ))}
                {base.said.map((one) => (
                  <span key={one} lang="en" className="block text-secondary wrap-anywhere">
                    {one}
                  </span>
                ))}
              </RowName>
              {isScored && (
                <Cell of="fits">
                  {base.score === null ? '–' : scoreText(texts, base.score)}{' '}
                  {repaired.has(base.id) && base.score !== null && (
                    <Link to={basePath(area, base.id, 'who')} aria-label={t('bases.together.repair.of', { title: visible(base.title) })} className="inline-block underline sm:ms-2 underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:py-3">
                      {t('bases.together.repair')}
                    </Link>
                  )}
                </Cell>
              )}
              <Cell of="gave">{base.was !== 'asked' ? t('bases.together.notAskedNow') : base.trouble !== null ? t(`bases.together.trouble.${base.trouble}`) : t(base.more ? 'bases.together.parts.more' : 'bases.together.parts', { count: base.found })}</Cell>
              <Cell of="time">{base.was === 'asked' ? msText(texts, base.ms) : '–'}</Cell>
            </Row>
          )
        })}
      </Table>
      {!isAll && all.length > FIRST_ROWS && (
        <Button className="mt-2" onClick={() => setAll(true)}>
          {t('bases.all', { count: all.length })}
        </Button>
      )}
    </div>
  )
}
