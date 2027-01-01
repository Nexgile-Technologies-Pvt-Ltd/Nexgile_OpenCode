/** What stands in these runs in the place of real names, numbers and days, and a look at ten of them (EVA-6). The Runtime replaced it before the set left it, and Studio never had the real ones. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSetOfRuns } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { LoadingRows } from '../../../shell/LoadingState'
import { Problem } from '../../changes/parts'
import { kindWord } from '../../content-rules/words'
import type { StudioClient } from '../../home-store'
import { BADGE } from '../../judges/parts'
import { Section, Values } from '../parts'
import { useKept } from '../use-kept'
import { cameOf, endLines } from './end'
import { Lines } from './RunRow'

type From = NonNullable<StudioSetOfRuns['from']>
/** What the checks of the content do not know as a kind. */
const KINDS: Readonly<Record<string, string>> = { date: 'studio.tests.runs.kind.date', id: 'studio.tests.runs.kind.id', by_hand: 'studio.tests.runs.kind.by_hand', own: 'studio.tests.runs.kind.own' }
export const replacedKind = (t: TFunction, kind: string): string => (Object.hasOwn(KINDS, kind) ? t(KINDS[kind]!) : kindWord(t, kind))

function nowWords(t: TFunction, { kind, made }: From['replaced'][number], moved: number | null): string {
  if (kind === 'date' && moved !== null) return t('studio.tests.runs.replaced.days', { count: Math.abs(moved), days: formatNumber(Math.abs(moved)) })
  return made.length === 0 ? '' : t('studio.tests.runs.replaced.such', { examples: formatList(made.map((one) => written(one)), { style: 'narrow' }) })
}

interface ReplacedProps {
  client: StudioClient
  params: { orgId: string; projectId: string; setId: string }
  from: From
  /** How many cases there are to look at. */
  cases: number
}

export function Replaced({ client, params, from, cases }: ReplacedProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const some = Math.min(cases, TEN)
  return (
    <Section title={t('studio.tests.runs.replaced.title')} name="replaced">
      {from.replaced.length === 0 ? <p data-nothing-replaced="">{t('studio.tests.runs.replaced.nothing')}</p> : (
        <table className="w-full border-collapse text-start text-label-sm" data-replaced="">
          <thead>
            <tr>{(['kind', 'places', 'now'] as const).map((column) => <th key={column} scope="col" className="border-b border-border py-1.5 pe-3 text-start font-normal text-secondary last:pe-0">{t(`studio.tests.runs.replaced.${column}`)}</th>)}</tr>
          </thead>
          <tbody>
            {from.replaced.map((one) => (
              <tr key={one.kind} className="align-top" data-replaced-kind={one.kind}>
                <th scope="row" className="border-b border-border py-1.5 pe-3 wrap-anywhere text-start font-normal">{replacedKind(t, one.kind)}</th>
                <td className="border-b border-border py-1.5 pe-3 tabular-nums">{formatNumber(one.places)}</td>
                <td dir="auto" className="border-b border-border py-1.5 wrap-anywhere">{nowWords(t, one, from.moved)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {from.replaced.some(({ kind }) => kind === 'name') && <p className="text-label-sm text-secondary">{t('studio.tests.runs.replaced.same')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {some > 0 && <SecondaryButton onClick={() => setOpen(true)} data-look-at-ten="">{t('studio.tests.runs.replaced.look', { count: some, number: formatNumber(some) })}</SecondaryButton>}
        <span className={`${BADGE} gap-1 bg-success-tint text-success`} data-looked-at=""><Check aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.tests.runs.replaced.looked')}</span>
      </div>
      {isOpen && <TenRuns client={client} params={params} onClose={() => setOpen(false)} />}
    </Section>
  )
}
const TEN = 10

/** Ten of the runs with every made-up value marked. */
function TenRuns({ client, params, onClose }: Pick<ReplacedProps, 'client' | 'params'> & { onClose(): void }) {
  const { t } = useTranslation()
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.cases', { params, query: { limit: TEN } }, { signal }), [client, params])
  const { value, error, again } = useKept(ask)
  return (
    <SettingsDialog
      name="ten-runs" wide="lg" scrollBody title={t('studio.tests.runs.ten.title')} description={<p>{t('studio.tests.runs.ten.about')}</p>} onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      {error !== null && <Problem error={error} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.tests.reading')} />}
      {value && (
        <ol className="flex min-w-0 flex-col gap-4" data-ten-runs={value.cases.length}>
          {value.cases.map((one) => {
            const choices = value.choices?.find(({ workflow }) => workflow === one.run?.workflow)
            const made = one.run?.made ?? []
            return (
              <li key={one.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3">
                <h3 dir="auto" className="font-semibold wrap-anywhere">{written(one.run?.title ?? '')}</h3>
                <Values values={one.input} fields={choices?.input ?? []} marks={made} />
                <div className="border-t border-border pt-2"><p className="text-label-sm text-secondary">{t('studio.tests.runs.column.result')}</p><Lines lines={endLines(t, cameOf(one), choices)} made={made} /></div>
              </li>
            )
          })}
        </ol>
      )}
    </SettingsDialog>
  )
}
