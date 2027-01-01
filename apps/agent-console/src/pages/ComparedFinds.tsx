/**
 * What a service that finds personal data sees beside the check of the Runtime (GRD-7): both look at the same made-up text, and each value stands there with how
 * sure each of the two is and what this area does with it.
 */
import { useId, useState } from 'react'
import type { Answer, ApiError } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Pill } from '../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { Said } from '../ui/Voice.tsx'
import type { OfServer } from './CheckServers.tsx'
import { kindsToHide } from './kinds.ts'

type Comparison = Answer<'checks.compare'>
type Compared = Extract<Comparison, { isAnswered: true }>['compared']
type Found = Compared['rows'][number]

const LANGUAGES = ['en', 'de'] as const
type Language = (typeof LANGUAGES)[number]

export function ComparedFinds({ area, server: { id, name } }: { area: string; server: OfServer['server'] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const field = useId()
  const [of, setOf] = useState<Language>(language === 'de' ? 'de' : 'en')
  const [state, setState] = useState<'idle' | 'asks' | { comparison: Comparison } | Lost | ApiError>('idle')
  const compare = async (): Promise<void> => {
    setState('asks')
    try {
      setState({ comparison: await client('checks.compare', { params: { area, check: id }, body: { language: of } }) })
    } catch (error) {
      setState(failureOf(error))
    }
  }
  const comparison = typeof state === 'object' && 'comparison' in state ? state.comparison : null
  return (
    <div className="space-y-2">
      <p className="text-secondary">{t('content.clouds.compare.about')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <label htmlFor={field} className="mb-1 block">
            {t('content.clouds.compare.language')}
          </label>
          <select id={field} value={of} onChange={(event) => setOf(event.target.value as Language)} className={FIELD}>
            {LANGUAGES.map((one) => (
              <option key={one} value={one}>
                {t(`content.clouds.compare.language.${one}`)}
              </option>
            ))}
          </select>
        </div>
        <Button aria-label={t('content.clouds.compare.of', { name: visible(name) })} disabled={state === 'asks'} onClick={() => void compare()}>
          {t('content.clouds.compare')}
        </Button>
      </div>
      <Said isResult when={state} className="empty:hidden">
        {state === 'asks' ? t('content.clouds.compare.asks') : comparison?.isAnswered ? t('content.clouds.compare.done', { count: comparison.compared.rows.length }) : null}
      </Said>
      {comparison?.isAnswered && <Beside compared={comparison.compared} />}
      <div role="alert" className="empty:hidden">
        {comparison && !comparison.isAnswered && (
          <Notice kind="bad" title={t('content.clouds.compare.failed')}>
            <p lang="en" className="break-words">
              {visible(comparison.why)}
            </p>
          </Notice>
        )}
        {state instanceof Lost && <Notice kind="bad">{t('content.clouds.compare.unsure')}</Notice>}
      </div>
      {state !== 'idle' && state !== 'asks' && !comparison && !(state instanceof Lost) && <ErrorNotice error={state as ApiError} />}
    </div>
  )
}

function Beside({ compared: { name, region, hasNoKey, least, text, rows } }: { compared: Compared }) {
  const texts = useTexts()
  const { t, language } = texts
  const number = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const place = region !== null ? t(hasNoKey ? 'content.clouds.compare.region.noKey' : 'content.clouds.compare.region', { region: visible(region) }) : hasNoKey ? t('content.clouds.compare.noKey') : null
  const sureOf = (sure: number | null): string => (sure === null ? t('content.clouds.compare.found') : number.format(sure))
  const theirsOf = ({ theirs }: Found): string =>
    theirs === null ? t('content.clouds.compare.notFound') : theirs.counts ? sureOf(theirs.sure) : t('content.clouds.compare.tooUnsure', { sure: sureOf(theirs.sure) })
  return (
    <div className="space-y-2" data-compared={rows.length}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium break-words">{t('content.clouds.compare.title', { name: visible(name) })}</p>
        {place && <Pill tone={hasNoKey ? 'good' : 'none'}>{place}</Pill>}
      </div>
      <p className="rounded-md bg-fill-selected px-3 py-2 break-words">{visible(text)}</p>
      <Table
        label={t('content.clouds.compare.title', { name: visible(name) })}
        look="small"
        columns={[
          { id: 'kind', name: t('content.clouds.compare.kind') },
          { id: 'ours', name: t('content.clouds.compare.ours') },
          { id: 'theirs', name: visible(name) },
          { id: 'holds', name: t('content.clouds.compare.holds') },
        ]}
      >
        {rows.map((row, index) => (
          <Row key={index} data-kind={row.kind}>
            <RowName>
              {kindOf(texts, row)}
              <span className="block text-secondary">{visible(row.words)}</span>
            </RowName>
            <Cell of="ours">{row.ours === null ? t('content.clouds.compare.notFound') : sureOf(row.ours)}</Cell>
            <Cell of="theirs">{theirsOf(row)}</Cell>
            <Cell of="holds" className="wrap-normal">{t(`content.rule.${row.then}`)}</Cell>
          </Row>
        ))}
      </Table>
      <p className="text-secondary">
        {least === null ? t('content.clouds.compare.sure') : t('content.clouds.compare.least', { least: number.format(least) })} {t('content.clouds.compare.stricter')}
      </p>
    </div>
  )
}

/** A kind that only the service has stands there with its word for it. */
function kindOf({ t }: Texts, { kind, as }: Found): string {
  const known = kindsToHide.find((one) => one === kind)
  return known ? t(`content.kind.${known}`) : t('content.clouds.compare.own', { as: visible(as ?? kind) })
}
