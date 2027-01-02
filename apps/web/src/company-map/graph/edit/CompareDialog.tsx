/** What this person wrote and what somebody else wrote meanwhile, beside each other (GRF-2). Nothing is lost by itself: for each entry the person says which one holds. */
import { useEffect, useRef } from 'react'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { idIn, kindOf, type MapText, takenBack, titleOf } from '@nexgile/agent-ontology/edit'
import { written } from '@nexgile/agent-spec/signs'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { rowsOf } from '../../../studio/ontology/entry-words'
import { useMapText } from '../../../studio/ontology/map-text'
import type { MapKind } from '../../../studio/ontology/map-entry'
import { stepWords } from './Changes'
import type { DialogProps } from './Dialogs'

export function CompareDialog({ desk, state, onDone }: DialogProps<'compare'>) {
  const t = useMapText()
  const { clashes, now, base, work, saving } = state
  const heading = useRef<HTMLHeadingElement>(null)
  const all = [...clashes]
  const first = all[0]?.[0]
  // the next one comes in the place of the one that was decided, and whoever listens hears which one it is
  useEffect(() => { heading.current?.focus() }, [first])
  const close = (): void => onDone(null)
  return (
    <SettingsDialog title={t('companyMap.graph.edit.clash.title')} onClose={close} wide="xl" scrollBody name="map-compare" onSubmit={close} actions={<PrimaryButton type="submit" data-compare-done="">{t(all.length === 0 ? 'companyMap.graph.edit.clash.done' : 'companyMap.graph.edit.clash.later')}</PrimaryButton>}>
      <p className="text-label-sm text-secondary">{t(all.length === 0 ? 'companyMap.graph.edit.clash.none' : 'companyMap.graph.edit.clash.about')}</p>
      {all.map(([key, theirs], at) => {
        const mine = now.get(key) ?? null
        const title = written(titleOf(mine ?? theirs?.text ?? base.get(key) ?? { id: idIn(key), content: {} }))
        const { gone } = takenBack(base, work, key)
        const decide = (whose: 'mine' | 'theirs') => () => { desk.decide(key, whose) }
        const [left, right] = [linesOf(t, mine), linesOf(t, theirs?.text ?? null)]
        const fields = [...new Map([...left, ...right].map(({ field, label }) => [field, label]))].filter(([field]) => textAt(left, field) !== textAt(right, field))
        return (
          <section key={key} aria-labelledby={`compare-${at}`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4" data-compare-entry={key}>
            <h3 id={`compare-${at}`} ref={at === 0 ? heading : undefined} tabIndex={-1} dir="auto" className="text-label font-semibold outline-none wrap-anywhere">{title} <span className="font-normal text-secondary">({t(kindOf(key) === 'match' ? 'studio.map.kind.match' : `companyMap.kind.${kindOf(key) as Exclude<CompanyMapKind, 'match'>}`)})</span></h3>
            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              {([['mine', mine, left], ['theirs', theirs?.text ?? null, right]] as const).map(([whose, text, rows]) => (
                <div key={whose} className="flex min-w-0 flex-col gap-2 rounded-lg bg-sunken p-3 text-label-sm" data-compare-side={whose}>
                  <h4 className="font-semibold">{t(`companyMap.graph.edit.clash.${whose}`)}</h4>
                  {text === null ? <p>{t(`companyMap.graph.edit.clash.${whose}Out`)}</p> : (
                    <dl className="flex min-w-0 flex-col gap-2">
                      {fields.map(([field, label]) => {
                        const said = textAt(rows, field)
                        return (
                          <div key={field} className="min-w-0">
                            <dt className="text-secondary">{label}</dt>
                            <dd dir="auto" className="font-medium whitespace-pre-line wrap-anywhere">{said === '' ? <span className="font-normal text-secondary">{t('companyMap.graph.edit.clash.nothing')}</span> : said}</dd>
                          </div>
                        )
                      })}
                      {fields.length === 0 && <p>{t('companyMap.graph.edit.clash.sameWords')}</p>}
                    </dl>
                  )}
                </div>
              ))}
            </div>
            {gone.length > 1 && <p className="text-label-sm text-secondary" data-compare-gone={gone.length}>{t('companyMap.graph.edit.clash.gone', { what: gone.map(({ what }) => stepWords(t, what)).join('; ') })}</p>}
            <div role="group" aria-labelledby={`compare-${at}`} className="flex flex-wrap gap-2">
              <SecondaryButton disabled={saving !== null} onClick={decide('mine')} data-take="mine">{t('companyMap.graph.edit.clash.takeMine')}</SecondaryButton>
              <SecondaryButton disabled={saving !== null} onClick={decide('theirs')} data-take="theirs">{t('companyMap.graph.edit.clash.takeTheirs')}</SecondaryButton>
            </div>
          </section>
        )
      })}
    </SettingsDialog>
  )
}
interface Line { field: string; label: string; text: string }
function linesOf(t: ReturnType<typeof useMapText>, text: MapText | null): Line[] {
  if (text === null) return []
  return [{ field: 'title', label: t('companyMap.write.title'), text: written(titleOf(text)) }, ...rowsOf(t, text.kind as MapKind, text.content).map(({ field, label, lines }) => ({ field, label, text: lines.join('\n') }))]
}
const textAt = (rows: readonly Line[], field: string): string => rows.find((one) => one.field === field)?.text ?? ''
