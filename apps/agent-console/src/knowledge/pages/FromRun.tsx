/** What a run has asked, on the pages where somebody tests a search (KBS-5, KNW-8). */
import { useEffect, useRef } from 'react'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { asOfRun, type OfRun } from '../testing.ts'
import { type OneBase, standsOutside } from '../words.ts'
import { Refused } from './Refused.tsx'

interface Props {
  area: string
  me: string
  /** This one may search as somebody else. */
  mayBeOther: boolean
  /** Null: several that are searched as one. */
  base: OneBase | null
  timeZone: string
  run: string
  read: string
  onKnown(asked: OfRun): void
  onToday(): void
}

/** Which run it was, and what is different to the search of then. */
export function FromRun({ area, me, mayBeOther, base, timeZone, run, read, onKnown, onToday }: Props) {
  const { t, language } = useTexts()
  const known = useAnswer('knowledge_bases.search_of_run', { params: { area, run, receipt: read } })
  const { data, error } = known
  const isAsked = useRef(false)
  useEffect(() => {
    if (!data || isAsked.current) return
    isAsked.current = true
    onKnown(data)
  }, [data])
  if (error) return <div className="mb-4"><Refused failure={{ error, isHeard: true }} /></div>
  if (!data) return <MayCome known={known} />
  const { version, group, inIndex, at, person, whereOfCase } = data
  const isOutside = base !== null && standsOutside(base)
  const when = momentIn(language, Date.parse(at), timeZone)
  const { isOther } = asOfRun(data, me, mayBeOther)
  return (
    <div className="mb-4">
      <Notice title={t('bases.test.run')}>
        <p>
          {group ? t(inIndex ? 'bases.test.run.asOneIndex' : 'bases.test.run.asOne', { at: when }) : inIndex ? t(isOutside ? 'bases.test.run.index' : 'bases.test.run.indexGone', { at: when }) : version === null ? t('bases.test.run.empty', { at: when }) : t('bases.test.run.what', { at: when, version })}{' '}
          {person === null ? t('bases.test.run.nobody') : t('bases.test.run.person', { name: visible(person.name ?? person.id) })}
        </p>
        {isOther && <p>{t('bases.test.run.other')}</p>}
        {whereOfCase.length > 0 && <p>{t('bases.test.run.where', { count: whereOfCase.length, fields: new Intl.ListFormat(language, { type: 'conjunction' }).format(whereOfCase.map(({ field }) => visible(field))) })}</p>}
        <p className="mt-2 flex flex-wrap items-center gap-3">
          <Link to={areaPath(area, 'runs', run)} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {t('bases.test.run.open')}
          </Link>
          {(base === null || (version !== base.inUse && !(inIndex && isOutside))) && <Button onClick={onToday}>{t('bases.test.run.today')}</Button>}
        </p>
      </Notice>
    </div>
  )
}
