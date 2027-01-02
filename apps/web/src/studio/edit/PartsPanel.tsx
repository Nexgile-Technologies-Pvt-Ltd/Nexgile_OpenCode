/** Everything that a project has, by its kind, with a way to make more of it. */
import { forwardRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Blocks, Boxes, ChevronRight, Hourglass, Plus, TriangleAlert } from 'lucide-react'
import { WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import type { PartName } from '@nexgile/agent-spec/schema'
import { type Finding, isError } from '@nexgile/agent-picture'
import { formatNumber } from '../../format'
import { FOCUS } from '../changes/parts'
import { idsOf, isNamed, partsListed } from './new-things'
import { Panel, PANEL_BUTTON } from './panel'
import { PART_ICON } from './part-icons'
import { partsWord, partWord, placeOfThing, titleOfThing, type Thing } from './things'
import type { Editing } from './use-editing'

export const PartsPanel = forwardRef<HTMLHeadingElement, { editing: Editing; onOpen(thing: Thing): void; onNew(part: PartName): void; onReady?(): void; onClose(): void }>(function PartsPanel({ editing: { files, findings, isLocked, groupsOn }, onOpen, onNew, onReady, onClose }, heading) {
  const { t } = useTranslation()
  const placesOf = (some: readonly Finding[]) => new Set(some.map(({ file, path }) => (path[0] === 'connections' || path[0] === 'models' ? `${file}\n${path[1]}` : `${file}\n`)))
  // what only waits for the approval of a person is no mistake, here as above the picture
  const waits = ({ code }: Finding): boolean => code !== undefined && WAITS_FOR_A_PERSON.has(code)
  const errors = findings.filter(isError)
  const [wrong, waiting] = [placesOf(errors.filter((one) => !waits(one))), placesOf(errors.filter(waits))]
  const markOf = (thing: Thing) => {
    const { file, path } = placeOfThing(thing)
    const place = `${file}\n${path[1] ?? ''}`
    if (wrong.has(place)) return <TriangleAlert aria-label={t('studio.canvas.toRepair')} className="size-4 shrink-0 text-destructive" />
    return waiting.has(place) ? <Hourglass aria-label={t('studio.edit.parts.waits')} className="size-4 shrink-0 text-secondary" /> : null
  }
  return (
    <Panel ref={heading} stickyHeader kind={<><Boxes aria-hidden="true" className="size-4" />{t('studio.edit.parts.kind')}</>} title={t('studio.edit.parts.title')} onClose={onClose} data-parts="">
      {onReady && !isLocked && (
        <button type="button" onClick={onReady} className={`${PANEL_BUTTON} self-start`} data-ready-open=""><Blocks aria-hidden="true" className="size-4 shrink-0" />{t('studio.ready.open')}</button>
      )}
      {partsListed(files, groupsOn).map((part) => {
        const things: Thing[] = isNamed(part) ? idsOf(files, part).map((id) => ({ part, id })) : files.has(placeOfThing({ part, id: '' }).file) ? [{ part, id: '' }] : []
        const Icon = PART_ICON[part]
        const canAdd = isNamed(part) || things.length === 0
        return (
          <section key={part} aria-label={partsWord(t, part)} className="min-w-0 rounded-lg border border-border bg-raised" data-parts-of={part}>
            <div className="flex min-h-10 min-w-0 items-center gap-2 rounded-t-lg border-b border-border bg-sunken px-2.5 py-1.5">
              <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <h4 className="min-w-0 text-label-sm font-semibold wrap-anywhere">{partsWord(t, part)}</h4>
              <span className="rounded-full border border-border bg-raised px-1.5 text-xs text-secondary tabular-nums">{formatNumber(things.length)}</span>
              {canAdd && !isLocked && <button type="button" onClick={() => onNew(part)} aria-label={t('studio.edit.parts.add', { what: partWord(t, part) })} className={`ms-auto inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-raised px-2 text-label-sm font-medium text-accent hover:border-accent hover:bg-accent-tint ${FOCUS}`} data-new-part={part}><Plus aria-hidden="true" className="size-3.5" />{t('studio.edit.parts.addShort')}</button>}
            </div>
            {things.length === 0
              ? <p className="px-3 py-2 text-label-sm text-secondary">{t('studio.form.empty')}</p>
              : (
                  <ul role="list" className="flex min-w-0 flex-col divide-y divide-border px-1">
                    {things.map((thing) => (
                      <li key={thing.id} className="min-w-0">
                        <button type="button" onClick={() => onOpen(thing)} className={`my-1 flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-start text-label-sm hover:bg-accent-tint hover:text-accent ${FOCUS}`} data-open-part={`${part}/${thing.id}`}>
                          <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{titleOfThing(files, thing) || partsWord(t, part)}</span>
                          {markOf(thing)}
                          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary rtl:rotate-180" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
          </section>
        )
      })}
    </Panel>
  )
})
