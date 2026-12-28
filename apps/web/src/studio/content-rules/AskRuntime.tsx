/**
 * Subjects and the servers of the company are only in the network of a Runtime (SAF-2). So a text can go to one that is connected, into an area for
 * tests, and it answers as a run there would do it. The text is locked for that Runtime on its way, and nobody keeps it.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioRuntimesPath } from '../paths'
import { useKept } from '../tests/use-kept'
import { Choice } from './parts'
import type { InRuntime } from './use-try'

export interface AskRuntimeProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  /** Why this person cannot ask one now. Null: they can. */
  lacks: 'project' | 'right' | null
  isBusy: boolean
  isAsking: boolean
  onAsk(where: InRuntime): void
  onStop(): void
}

export function AskRuntime({ client, orgId, orgSlug, lacks, isBusy, isAsking, onAsk, onStop }: AskRuntimeProps) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useKept(lacks === null ? read : null)
  const [chosen, setChosen] = useState('')
  if (lacks !== null) return <p className="text-label-sm text-secondary" data-rules-cannot-ask={lacks}>{t(`studio.contentRules.try.runtime.lacks.${lacks}`)}</p>
  if (!value) return error === null ? <Reading text={t('studio.contentRules.try.runtime.reading')} /> : <Problem error={error} onRetry={again} reading={reading} />
  const places = value.runtimes.flatMap(({ id, name, state, areas }) => (state === 'connected' ? areas.filter(({ texts }) => texts).map((area) => ({ word: `${id} ${area.id}`, runtimeId: id, name, area: area.id })) : []))
  const place = places.find(({ word }) => word === chosen) ?? places[0]
  if (!place) return <Notice tone="info"><span data-rules-cannot-ask="none">{t('studio.contentRules.try.runtime.none')} <ShellLink href={studioRuntimesPath(orgSlug)} className={LINK}>{t('studio.contentRules.try.runtime.open')}</ShellLink></span></Notice>
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2" data-rules-ask-runtime="">
      <Choice isLong name="try-runtime" label={t('studio.contentRules.try.runtime.label')} value={place.word} options={places.map(({ word, name, area }) => [word, t('studio.contentRules.where.runtimeArea', { name, area })] as const)} onChange={setChosen} className="flex-1 basis-52" />
      {isAsking
        ? <SecondaryButton onClick={onStop} className="h-9 max-md:h-11" data-rules-stop-asking="">{t('studio.contentRules.try.runtime.stop')}</SecondaryButton>
        : <SecondaryButton onClick={() => onAsk({ runtimeId: place.runtimeId, area: place.area, name: place.name })} disabled={isBusy} className="h-9 max-md:h-11" data-rules-ask-there="">{t('studio.contentRules.try.runtime.ask')}</SecondaryButton>}
      <p role="status" className="basis-full text-label-sm text-secondary empty:sr-only">{isAsking && t('studio.contentRules.try.runtime.waiting', { name: place.name })}</p>
    </div>
  )
}
