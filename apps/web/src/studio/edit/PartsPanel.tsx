/** Everything that a project has, by its kind, with a way to make more of it. */
import { forwardRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, TriangleAlert } from 'lucide-react'
import { PART_NAMES, type PartName } from '@nexgile/agent-spec/schema'
import { isError } from '../canvas/picture'
import { FOCUS, LINK } from '../changes/parts'
import { idsOf, isNamed } from './new-things'
import { Panel, PANEL_LABEL } from './panel'
import { partWord, placeOfThing, titleOfThing, type Thing } from './things'
import type { Editing } from './use-editing'

export const PartsPanel = forwardRef<HTMLHeadingElement, { editing: Editing; onOpen(thing: Thing): void; onNew(part: PartName): void; onClose(): void }>(function PartsPanel({ editing: { files, findings, isLocked }, onOpen, onNew, onClose }, heading) {
  const { t } = useTranslation()
  const wrong = new Set(findings.filter(isError).map(({ file, path }) => (path[0] === 'connections' || path[0] === 'models' ? `${file}\n${path[1]}` : `${file}\n`)))
  const isWrong = (thing: Thing) => {
    const { file, path } = placeOfThing(thing)
    return wrong.has(`${file}\n${path[1] ?? ''}`)
  }
  const wordOf = (part: PartName) => (part === 'manifest' ? partWord(t, part) : part === 'connections' || part === 'models' ? t(`studio.edit.parts.${part}`) : t(`studio.code.kinds.${part}`))
  return (
    <Panel ref={heading} kind={t('studio.edit.parts.kind')} title={t('studio.edit.parts.title')} onClose={onClose} data-parts="">
      {PART_NAMES.map((part) => {
        const things: Thing[] = isNamed(part) ? idsOf(files, part).map((id) => ({ part, id })) : files.has(placeOfThing({ part, id: '' }).file) ? [{ part, id: '' }] : []
        const canAdd = isNamed(part) || things.length === 0
        return (
          <section key={part} aria-label={wordOf(part)} className="flex min-w-0 flex-col gap-1" data-parts-of={part}>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <h4 className={PANEL_LABEL}>{wordOf(part)}</h4>
              {canAdd && !isLocked && <button type="button" onClick={() => onNew(part)} aria-label={t('studio.edit.parts.add', { what: partWord(t, part) })} className={`inline-flex min-h-7 items-center gap-1 rounded-sm ${LINK} ${FOCUS}`} data-new-part={part}><Plus aria-hidden="true" className="size-3.5" />{t('studio.edit.parts.addShort')}</button>}
            </div>
            {things.length === 0
              ? <p className="text-label-sm text-secondary">{t('studio.form.empty')}</p>
              : (
                  <ul role="list" className="flex min-w-0 flex-col">
                    {things.map((thing) => (
                      <li key={thing.id} className="min-w-0">
                        <button type="button" onClick={() => onOpen(thing)} className={`flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-start text-label-sm hover:bg-fill-hover ${FOCUS}`} data-open-part={`${part}/${thing.id}`}>
                          <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{titleOfThing(files, thing) || wordOf(part)}</span>
                          {isWrong(thing) && <TriangleAlert aria-label={t('studio.canvas.toRepair')} className="size-4 shrink-0 text-destructive" />}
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
