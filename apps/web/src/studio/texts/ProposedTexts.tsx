/** The texts that the organisation proposes for a new project (LIB-3): each one comes with it, unless the person takes it out here. */
import { useCallback, useEffect, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioTextInfo, StudioUnitList } from '@nexgile/platform-client'
import { FieldMissing } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { placeOfNew, type UnitId } from '../units/unit-words'
import { fitsHere } from './taking'

export interface ProposedTextsProps {
  client: StudioClient
  orgId: string
  /** The units that the person sees, when there are some. */
  units: StudioUnitList | null
  /** Where the project will belong. Undefined: the person did not say it. */
  unitId: UnitId | undefined
  /** Another number: ask again. */
  round: number
  /** Those that the person does not want. */
  without: ReadonlySet<string>
  disabled: boolean
  onWithout(next: Set<string>): void
  /** What is proposed here, whenever it is known or changes. */
  onProposed(texts: readonly StudioTextInfo[]): void
}

const NONE: readonly StudioTextInfo[] = []

export function ProposedTexts({ client, orgId, units, unitId, round, without, disabled, onWithout, onProposed }: ProposedTextsProps) {
  const { t } = useTranslation()
  const id = useId()
  const answer = useRead(useCallback((signal: AbortSignal) => client.call('studio.texts.list', { params: { orgId } }, { signal }), [client, orgId, round])) // eslint-disable-line react-hooks/exhaustive-deps -- `round` asks again
  const { value } = answer
  const proposed = useMemo(() => {
    const place = unitId === undefined ? (units && placeOfNew(units)) ?? null : unitId
    return value ? value.texts.filter((text) => text.proposed !== undefined && fitsHere(text, units?.units ?? [], place)) : NONE
  }, [value, units, unitId])
  useEffect(() => onProposed(proposed), [proposed, onProposed])
  // The project can be made without them, and its page offers the same texts later
  if (!value) return <FieldMissing answer={answer} label={t('studio.texts.proposed.heading')} />
  if (proposed.length === 0) return null
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled} aria-describedby={`${id}-hint`} data-proposed-texts={proposed.length}>
      <legend className="text-label-sm font-medium">{t('studio.texts.proposed.heading')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.texts.proposed.hint')}</p>
      <div className="flex max-h-48 min-w-0 flex-col overflow-y-auto">
        {proposed.map((text) => (
          <label key={text.id} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
            <input
              type="checkbox" checked={!without.has(text.id)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-proposed-text={text.name}
              onChange={({ target }) => { const next = new Set(without); if (target.checked) next.delete(text.id); else next.add(text.id); onWithout(next) }}
            />
            <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{written(text.title)}</span>
            <span className="shrink-0 text-secondary">{t(text.proposed === 'always' ? 'studio.texts.proposed.always' : 'studio.texts.proposed.whenNeeded')}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
