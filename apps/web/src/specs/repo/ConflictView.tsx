/**
 * One conflicting file of an import (SPC-13 step 6): each region both sides changed differently, the text here and the
 * repository's side by side (`sideBySideRows`, as the History tab's compare view), with a side per region, or for the
 * whole file **Keep ours** or **Take theirs**, or **Edit** the merged text by hand (conflict markers are refused).
 * The text agreed on between regions is not shown: it is kept as merged.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecImportFile } from '@nexgile/platform-client'
import type { SideBySideRow } from '@nexgile/shared/artifacts/version-diff'
import { conflictRegions, hasConflictMarkers, regionRows, textWith, type ConflictChoice } from './model'

/** A line only one side has, or that differs, is tinted on that side. */
function Side({ cell, differs }: { cell: SideBySideRow['left']; differs: boolean }) {
  return (
    <td className={`w-1/2 whitespace-pre-wrap break-words border-l border-border px-2 py-0.5 align-top font-mono text-label-sm first:border-l-0 ${cell && differs ? 'bg-accent/10' : ''}`}>
      {cell ? cell.text || ' ' : ''}
    </td>
  )
}

/** The side each region has now: from a per-region choice, or the whole file's side. */
export function sidesOf(regionCount: number, choice: ConflictChoice | undefined): Array<'mine' | 'theirs' | null> {
  if (choice?.kind === 'take') return Array.from({ length: regionCount }, () => choice.side)
  if (choice?.kind === 'regions') return Array.from({ length: regionCount }, (_, i) => choice.sides[i] ?? null)
  return Array.from({ length: regionCount }, () => null)
}

export function ConflictView({ file, choice, onChange, disabled = false }: { file: SpecImportFile; choice: ConflictChoice | undefined; onChange(choice: ConflictChoice): void; disabled?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const regions = conflictRegions(file)
  const sides = sidesOf(regions.length, choice)
  const pick = (index: number, side: 'mine' | 'theirs') => {
    const next = [...sides]
    next[index] = side
    onChange(next.every((s) => s === side) ? { kind: 'take', side } : { kind: 'regions', sides: next })
  }
  const whole = choice?.kind === 'take' ? choice.side : null
  const editing = choice?.kind === 'edit'
  const button = (on: boolean) => `rounded-md border px-2 py-1 text-label-sm ${on ? 'border-accent bg-accent/10 font-medium' : 'border-border hover:bg-foreground/[0.06]'}`
  return (
    <section aria-labelledby={`${id}-path`} className="flex flex-col gap-2 rounded-md border border-border p-3" data-conflict-file={file.path}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`${id}-path`} className="break-all font-mono text-label-sm font-medium">{file.path}</h4>
        <div role="group" aria-label={t('specs.repo.conflict.wholeFile', { path: file.path })} className="flex flex-wrap gap-x-1 gap-y-2">
          <button type="button" className={button(whole === 'mine')} aria-pressed={whole === 'mine'} disabled={disabled} onClick={() => onChange({ kind: 'take', side: 'mine' })} data-conflict-take="mine">
            {t('specs.repo.conflict.keepOurs')}
          </button>
          <button type="button" className={button(whole === 'theirs')} aria-pressed={whole === 'theirs'} disabled={disabled} onClick={() => onChange({ kind: 'take', side: 'theirs' })} data-conflict-take="theirs">
            {t('specs.repo.conflict.takeTheirs')}
          </button>
          <button
            type="button"
            className={button(editing)}
            aria-pressed={editing}
            disabled={disabled}
            onClick={() => onChange({ kind: 'edit', text: choice?.kind === 'edit' ? choice.text : textWith(file, sides) })}
            data-conflict-edit=""
          >
            {t('specs.repo.conflict.edit')}
          </button>
        </div>
      </div>
      {choice?.kind === 'edit'
        ? (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t('specs.repo.conflict.editLabel', { path: file.path })}</label>
              <textarea
                id={`${id}-text`}
                rows={12}
                value={choice.text}
                disabled={disabled}
                onChange={(event) => onChange({ kind: 'edit', text: event.target.value })}
                aria-invalid={hasConflictMarkers(choice.text) ? true : undefined}
                aria-describedby={hasConflictMarkers(choice.text) ? `${id}-text-problem` : undefined}
                className="rounded-md border border-border bg-background px-2 py-1 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                data-conflict-text=""
              />
              {hasConflictMarkers(choice.text) && <p id={`${id}-text-problem`} className="text-label-sm text-destructive" data-conflict-markers="">{t('specs.repo.conflict.markers')}</p>}
            </div>
          )
        : regions.map((region, index) => (
            <div key={index} className="flex flex-col gap-1" data-conflict-region={index}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-label-sm text-foreground/70">{t('specs.repo.conflict.region', { number: index + 1, count: regions.length })}</p>
                <div role="radiogroup" aria-label={t('specs.repo.conflict.regionSide', { number: index + 1 })} className="flex gap-3 text-label-sm">
                  <label className="flex items-center gap-1">
                    <input type="radio" name={`${id}-r${index}`} checked={sides[index] === 'mine'} disabled={disabled} onChange={() => pick(index, 'mine')} data-region-side="mine" />
                    {t('specs.repo.conflict.keepOurs')}
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="radio" name={`${id}-r${index}`} checked={sides[index] === 'theirs'} disabled={disabled} onChange={() => pick(index, 'theirs')} data-region-side="theirs" />
                    {t('specs.repo.conflict.takeTheirs')}
                  </label>
                </div>
              </div>
              <div className="overflow-x-auto rounded border border-border">
                <table className="w-full table-fixed border-collapse">
                  <thead>
                    <tr className="bg-foreground/[0.04] text-left text-label-sm">
                      <th scope="col" className="w-1/2 px-2 py-1 font-medium">{t('specs.repo.conflict.ours')}</th>
                      <th scope="col" className="w-1/2 border-l border-border px-2 py-1 font-medium">{t('specs.repo.conflict.theirs')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {regionRows(region).map((row, r) => (
                      <tr key={r} data-row-kind={row.kind}>
                        <Side cell={row.left} differs={row.kind !== 'same'} />
                        <Side cell={row.right} differs={row.kind !== 'same'} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
    </section>
  )
}
