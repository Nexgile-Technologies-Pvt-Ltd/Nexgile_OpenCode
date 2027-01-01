/** What somebody changes at a source in a document system: its name, how often it is read, and for an administrator the place, the account and who may find its documents (KBS-8). */
import { useId, useRef, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { changedPlace, type SystemConnection, type WrittenPlace, type WrongPlace, writtenPlace, wrongPlace } from '../document-systems.ts'
import type { SystemSource } from '../sources.ts'
import { useAct } from './act.tsx'
import { AtOnceField, ConnectionField, PlaceField, PlaceMore, RightsField } from './PlaceFields.tsx'
import { DeleteSource, type OfSource } from './SourceCard.tsx'

/** `connections`: null for whoever may not choose a place, because its names are those that the account sees. */
export function SystemForm({ connections, ...of }: OfSource & { source: SystemSource; connections: readonly SystemConnection[] | null }) {
  const { area, base, source, known } = of
  const { t } = useTexts()
  const { client } = useConsole()
  /** What the person began with. */
  const [first, setFirst] = useState(source)
  const [written, setWritten] = useState<WrittenPlace>(() => writtenPlace(source))
  const [wrong, setWrong] = useState<WrongPlace>({})
  const [round, setRound] = useState(0)
  const form = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const act = useAct(known)
  const id = useId()
  const isWrong = Object.keys(wrongPlace(written, { isNew: false })).length > 0
  const changed = changedPlace(first, written)
  const isDirty = isWrong || changed !== null
  const takeNew = (): void => {
    setFirst(source)
    setWritten(writtenPlace(source))
    setWrong({})
    setRound(round + 1)
  }
  // this person has just changed it, or has not begun to: the page shows what holds
  if (first.seen !== source.seen && (!isDirty || (!isWrong && changedPlace(source, written) === null))) takeNew()
  const fields = { area, base, system: source.kind, written, wrong, onChange: (more: Partial<WrittenPlace>) => setWritten({ ...written, ...more }) }
  const keep = (): void => {
    const found = wrongPlace(written, { isNew: false })
    setWrong(found)
    const [field] = Object.keys(found)
    if (field !== undefined) return focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, button)`))
    if (changed === null) return
    void act.run(() => client('knowledge_bases.set_source', { params: { area: area.id, base: base.id, source: source.id }, body: { ...changed, seen: first.seen } }), {
      isDone: ({ sources }) => sources.some((one) => one.id === source.id && one.system !== null && changedPlace(one as SystemSource, written) === null),
      said: t(changed.system ? 'bases.sources.kept.reads' : 'bases.sources.kept'),
    })
  }
  return (
    <section aria-labelledby={`${id}-settings`}>
      <h3 id={`${id}-settings`} className="mb-2 text-label font-semibold">
        {t('bases.sources.settings')}
      </h3>
      <div ref={form} className="space-y-4">
        <div key={round} className="max-w-3xl space-y-4">
          <PlaceMore {...fields} />
          <AtOnceField {...fields} />
          {connections === null ? (
            <p className="text-label text-secondary">{t('bases.sources.place.byAdministrator')}</p>
          ) : (
            <>
              <PlaceField {...fields} />
              <RightsField {...fields} />
              <ConnectionField {...fields} connections={connections} />
            </>
          )}
        </div>
        {isDirty && first.seen !== source.seen && (
          <div role="alert">
            <Notice title={t('bases.sources.faster')}>{t('bases.sources.faster.more')}</Notice>
          </div>
        )}
        {isDirty && (
          <div className="flex flex-wrap items-center gap-3">
            <Button look="main" disabled={act.isBusy} aria-describedby={id} onClick={keep}>
              {t('bases.sources.keep')}
            </Button>
            <Button disabled={act.isBusy} onClick={takeNew}>
              {t('bases.sources.discard')}
            </Button>
            <p id={id} className="min-w-0 flex-1 basis-48 text-label text-secondary">
              {changed?.system && t(changed.system.place !== undefined ? 'bases.sources.keep.place' : 'bases.sources.keep.again')}
            </p>
          </div>
        )}
        {act.trouble}
        <DeleteSource {...of} />
      </div>
    </section>
  )
}
