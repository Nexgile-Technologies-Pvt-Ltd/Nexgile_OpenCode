/** The time that the whole page is about, and the way to its paper (SEE-6). It stands beside the heading. */
import { useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { type Asked, pathToChanges, type Time, TIMES } from './asked.ts'

const OWN = 'own'

/** `shown`: the days of the answer, for the fields of a time of one's own. */
export function TimeOfPage({ area, asked, shown }: { area: string; asked: Asked; shown: { from: string; to: string } | null }) {
  const { t } = useTexts()
  const { address } = useConsole()
  /** The person has chosen a time of their own and not said which one yet. */
  const [isAsked, setAsked] = useState(false)
  const isOwn = asked.days === '' || isAsked
  const go = (next: Partial<Asked>): void => {
    setAsked(false)
    address.go(pathToChanges(area, asked, next))
  }
  return (
    <div className="flex min-w-0 flex-wrap items-end justify-end gap-3 max-sm:justify-start">
      {isOwn && (
        <ListForm
          className="mb-0!"
          values={{ from: asked.from || (shown?.from ?? ''), to: asked.to || (shown?.to ?? '') }}
          from=""
          found={null}
          send={t('changes.over.time.show')}
          onSend={({ from = '', to = '' }) => from !== '' && to !== '' && go(from <= to ? { from, to } : { from: to, to: from })}
        >
          <ListField label={t('changes.over.time.from')} className="basis-36"><input name="from" type="date" required className={FIELD} /></ListField>
          <ListField label={t('changes.over.time.to')} className="basis-36"><input name="to" type="date" required className={FIELD} /></ListField>
        </ListForm>
      )}
      <ListField label={t('changes.over.time')} className="w-44">
        <select value={isOwn ? OWN : asked.days} onChange={({ target: { value } }) => (value === OWN ? setAsked(true) : go({ days: value as Time }))} className={FIELD}>
          {TIMES.map((one) => <option key={one} value={one}>{t(`changes.over.time.${one}`)}</option>)}
          <option value={OWN}>{t('changes.over.time.own')}</option>
        </select>
      </ListField>
      <LinkButton to={pathToChanges(area, asked, {}, ['print'])}>{t('changes.over.saveAs')}</LinkButton>
    </div>
  )
}
