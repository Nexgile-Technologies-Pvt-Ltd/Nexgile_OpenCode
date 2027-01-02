/** How the knowledge bases of the area are chosen when more are searched as one than are all asked (KNW-8). An administrator says it for the whole area, because a model costs money. */
import { clearOf, isUnclear } from '@nexgile/agent-spec/answers'
import { useId, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { dollarsIn } from '../../ui/dollars.ts'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { money } from '../searching.ts'
import { ALL_ASKED, type Choosing } from '../together.ts'
import { makerName } from '../words.ts'
import { Refused } from './Refused.tsx'

const WAYS = ['meaning', 'model'] as const satisfies ReadonlyArray<Choosing['by']>

export function HowChosen({ area, timeZone }: { area: AreaOfMe; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const known = useAnswer('knowledge_groups.choosing', { params: { area: area.id } })
  const { data } = known
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.together.how')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-3 text-label">
            <p>{t('bases.together.how.few', { most: ALL_ASKED })}</p>
            <p>{data.by === 'model' ? t('bases.together.how.by.model', { usd: dollarsIn(language, data.mostUsd) }) : t('bases.together.how.by.meaning')}</p>
            {!data.models[data.by] && <p className="font-medium">{t(`bases.together.how.without.${data.by}`)}</p>}
            {data.today && data.today.choices > 0 && <p className="text-secondary">{t('bases.together.how.today', { count: data.today.choices, usd: dollarsIn(language, data.today.usd) })}</p>}
            {data.changed && <p className="text-secondary">{t('bases.byAt', { who: makerName(texts, data.changed.by), at: momentIn(language, Date.parse(data.changed.at), timeZone) })}</p>}
            {data.mayChange && <Change area={area.id} known={known} choosing={data} />}
          </div>
        )}
      </KnownPart>
    </section>
  )
}

function Change({ area, known, choosing }: { area: string; known: Shown<Choosing>; choosing: Choosing }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [by, setBy] = useState(choosing.by)
  const [usd, setUsd] = useState(clearOf(choosing.mostUsd))
  const [isWrong, setWrong] = useState(false)
  /** Of what this person has looked at. Nothing of somebody else is replaced in silence. */
  const seen = useRef(choosing.seen)
  const form = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const most = money(usd)
  return (
    <ReasonDialog
      label={t('bases.together.how.change')}
      title={t('bases.together.how')}
      confirm={t('bases.change.go')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      onOpen={() => {
        setBy(choosing.by)
        setUsd(clearOf(choosing.mostUsd))
        setWrong(false)
        seen.current = choosing.seen
      }}
      isReady={() => {
        const isBad = by === 'model' && (most === null || most < 0.01 || most > 1_000)
        setWrong(isBad)
        if (isBad) focusOn(() => form.current?.querySelector<HTMLElement>('[data-field="usd"] input'))
        return !isBad
      }}
      send={() => client('knowledge_groups.set_choosing', { params: { area }, body: { by, mostUsd: by === 'model' ? most! : Number(choosing.mostUsd), seen: seen.current } })}
      failed={(failure) => {
        // whoever has read that somebody else was faster goes over it with the next press
        if (failure.error?.reason === 'changed') seen.current = choosing.seen
        return <Refused failure={failure} />
      }}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => choosing.by === by && (by !== 'model' || Number(choosing.mostUsd) === most)}
      said={() => t('bases.together.how.said')}
      onDone={() => void known.refresh()}
    >
      <div ref={form} className="space-y-4">
        <p className="text-label text-secondary">{t('bases.together.how.area')}</p>
        <Choices field="by" label={t('bases.together.how.question')} error={null}>
          <div className="space-y-1">
            {WAYS.map((way) => (
              <label key={way} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
                <input type="radio" name="by" checked={by === way} onChange={() => setBy(way)} className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block font-medium">{t(`bases.together.how.${way}`)}</span>
                  <span className="block text-secondary">{t(`bases.together.how.${way}.more`)}</span>
                </span>
              </label>
            ))}
          </div>
        </Choices>
        {!choosing.models[by] && <Notice>{t(`bases.together.how.without.${by}`)}</Notice>}
        {by === 'model' && (
          <Field field="usd" label={t('bases.together.how.usd')} hint={t('bases.together.how.usd.more')} error={isWrong ? t(isUnclear(usd.trim()) ? 'inbox.field.unclear' : 'bases.how.wrong.usd') : null}>
            {({ className, ...shared }) => <input {...shared} inputMode="decimal" value={usd} maxLength={10} onChange={(event) => setUsd(event.target.value)} className={`${className} max-w-32`} />}
          </Field>
        )}
      </div>
    </ReasonDialog>
  )
}
