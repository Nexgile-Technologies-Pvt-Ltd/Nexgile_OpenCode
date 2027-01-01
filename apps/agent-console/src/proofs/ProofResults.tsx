/** What a check has found: how many of everything, each step with its result, and the report without anything of the company. */
import { type Ref, useState } from 'react'
import { lengthIn } from '../runs/lengths.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { isAtWork, STATES, TONES } from '../systems/check/words.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Pill } from '../ui/Pill.tsx'
import { saveText } from '../ui/save-text.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { momentIn } from '../ui/time.ts'
import { Said } from '../ui/Voice.tsx'
import type { ProofKind } from './address.ts'
import { apartWords, countsOf, endWords, factWords, inOrder, isBad, type LastProof, type Result, stepWords, whyWords } from './words.ts'

interface OfProof {
  area: string
  kind: ProofKind
  name: string
  /** What people call it: `PostgreSQL`. */
  title: string
}
export interface ProofResultsProps {
  /** Undefined: the keyboard goes elsewhere, because the check is still at work. */
  heading: Ref<HTMLHeadingElement> | undefined
  of: OfProof
  last: LastProof
  /** Of the area. */
  timeZone: string
}

export function ProofResults({ heading, of, last, timeZone }: ProofResultsProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { kind, name, title } = of
  const { now, by, at, why, state, isOld } = last
  const results = now?.results ?? []
  const counts = countsOf(results)
  const goesOn = isAtWork(last)
  const about = [now?.version ? t('proofs.version', { version: visible(now.version) }) : null, now && t('proofs.steps', { count: results.length }), now && lengthIn(language, now.ms)].filter(Boolean).join(' · ')
  return (
    <section aria-labelledby="found" className="space-y-3 rounded-lg border bg-paper py-4 text-label">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4">
        <h2 id="found" ref={heading} tabIndex={-1} className="min-w-0 text-label-lg font-semibold wrap-anywhere">
          {visible(title)} · {visible(name)}
        </h2>
        <p className="text-secondary">{about}</p>
      </div>
      <p className="px-4 text-secondary">
        {t('connections.check.byAt', { name: by.name === null ? t('connections.history.somebody') : visible(by.name), at: momentIn(language, Date.parse(at), timeZone) })}
      </p>
      {!goesOn && why !== null && (
        <div className="px-4">
          <Notice kind={state === 'failed' ? 'bad' : 'info'}>{endWords(texts, last, title)}</Notice>
        </div>
      )}
      {!goesOn && isOld && (
        <div className="px-4">
          <Notice>{t('proofs.isOld')}</Notice>
        </div>
      )}
      {results.length > 0 && (
        <>
          <ul aria-label={t('connections.check.howMany')} className="flex flex-wrap gap-2 px-4">
            {STATES.filter((one) => counts[one] > 0).map((one) => (
              <li key={one}>
                <Pill tone={TONES[one]}>{t(`proofs.state.${one}.count`, { count: counts[one] })}</Pill>
              </li>
            ))}
          </ul>
          <Table label={t('connections.check.results')} look="short" isInCard columns={[{ id: 'step', name: t('proofs.column.step'), className: '@md:w-2/5' }, { id: 'result', name: t('connections.check.column.result') }, { id: 'took', name: t('connections.check.column.took') }]}>
            {inOrder(results).map((one) => (
              <Row key={`${one.step} ${one.about}`} data-result={one.about === null ? one.step : `${one.step} ${one.about}`}>
                <RowName>{stepWords(texts, one)}</RowName>
                <Cell>
                  <OneResult kind={kind} result={one} />
                </Cell>
                <Cell of="took" className="@md:whitespace-nowrap">
                  {one.ms === null ? null : lengthIn(language, one.ms)}
                </Cell>
              </Row>
            ))}
          </Table>
        </>
      )}
      {!goesOn && now && <SaveReport of={of} check={last.id} />}
    </section>
  )
}

function OneResult({ kind, result }: { kind: ProofKind; result: Result }) {
  const texts = useTexts()
  const { t } = texts
  const { state, differs, facts } = result
  const beside = [whyWords(texts, result), factWords(texts, facts)].filter((one) => one !== null)
  return (
    <>
      <Pill tone={isBad(result) ? 'bad' : TONES[state]}>{t(`proofs.state.${state}`)}</Pill> {beside.length > 0 && <span className="text-secondary">{beside.join(' · ')}</span>}
      {differs.length > 0 && (
        <ul className="mt-1 space-y-1">
          {differs.map((one, index) => (
            <li key={index} className="wrap-anywhere">
              {apartWords(texts, kind, one)}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function SaveReport({ of: { area, kind, name }, check }: { of: OfProof; check: string }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<null | 'asks' | 'saved' | ReturnType<typeof failureOf>>(null)
  const save = async (): Promise<void> => {
    setState('asks')
    try {
      const file = await client('proofs.file', { params: { area, kind, name, check } })
      saveText(file.name, file.text)
      setState('saved')
    } catch (error) {
      setState(failureOf(error))
    }
  }
  return (
    <div className="space-y-3 px-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={state === 'asks'} onClick={() => void save()}>
          {t('connections.check.save')}
        </Button>
        <p className="text-secondary">{t('proofs.file.what')}</p>
      </div>
      <Said isResult when={state} className="empty:hidden">
        {state === 'saved' ? t('connections.check.saved') : null}
      </Said>
      {state instanceof Lost ? (
        <div role="alert">
          <Notice kind="bad">{t('connections.check.save.lost')}</Notice>
        </div>
      ) : (
        state !== null && typeof state === 'object' && <ErrorNotice error={state} />
      )}
    </div>
  )
}
