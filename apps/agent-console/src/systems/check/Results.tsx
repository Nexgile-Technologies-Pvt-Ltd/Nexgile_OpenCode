/** What a check has found: how many of everything, each action with its result, and the two files without anything of the account. */
import { type Ref, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { lengthIn } from '../../runs/lengths.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { saveText } from '../../ui/save-text.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import type { OfCheck } from './CheckPage.tsx'
import { type CanCheck, countsOf, differenceWords, endWords, inOrder, isAtWork, type LastCheck, leftWords, nameOf, type Result, STATES, TONES, whyWords } from './words.ts'

export interface ResultsProps {
  /** Undefined: the keyboard goes elsewhere, because the check is still at work. */
  heading: Ref<HTMLHeadingElement> | undefined
  of: OfCheck
  last: LastCheck
  asks: CanCheck['asks']
  /** Of the area. */
  timeZone: string
}

/** What it is, where it is no action. */
const KINDS = { start: 'connections.check.of.start', choice: 'connections.check.of.choice', fields: 'connections.check.of.fields' } as const satisfies Partial<Record<Result['kind'], TextKey>>

export function Results({ heading, of, last, asks, timeZone }: ResultsProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { app, connection } = of
  const { now, account, by, at, what, why, state, isOld } = last
  const results = now?.results ?? []
  const counts = countsOf(results)
  const goesOn = isAtWork(last)
  const rows = inOrder(results)
  return (
    <section aria-labelledby="found" className="space-y-3 rounded-lg border bg-paper py-4 text-label">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4">
        <h2 id="found" ref={heading} tabIndex={-1} className="min-w-0 text-label-lg font-semibold wrap-anywhere">
          {app.name}{app.sign_in.none === undefined && ` · ${account === null ? connection : t('connections.check.account', { name: visible(account) })}`}
        </h2>
        <p className="text-secondary">
          {t('connections.check.size', { actions: t('connections.check.size.actions', { count: Object.keys(app.actions).length }), starts: t('connections.check.size.starts', { count: Object.keys(app.starts ?? {}).length }) })}
          {now && ` · ${lengthIn(language, now.ms)}`}
        </p>
      </div>
      <p className="px-4 text-secondary">
        {t('connections.check.byAt', { name: by.name === null ? t('connections.history.somebody') : visible(by.name), at: momentIn(language, Date.parse(at), timeZone) })} {t(what === 'changes' ? 'connections.check.wasWhole' : 'connections.check.onlyRead')} {!goesOn && last.left.length === 0 && leftWords(texts, last)}
      </p>
      {!goesOn && why !== null && (
        <div className="px-4">
          <Notice kind={state === 'failed' ? 'bad' : 'info'}>{endWords(texts, last, app.name)}</Notice>
        </div>
      )}
      {!goesOn && isOld && (
        <div className="px-4">
          <Notice>{t('connections.check.isOld')}</Notice>
        </div>
      )}
      {rows.length > 0 && (
        <>
          <ul aria-label={t('connections.check.howMany')} className="flex flex-wrap gap-2 px-4">
            {STATES.filter((one) => counts[one] > 0).map((one) => (
              <li key={one}>
                <Pill tone={TONES[one]}>{t(`connections.check.state.${one}.count`, { count: counts[one] })}</Pill>
              </li>
            ))}
          </ul>
          <Table label={t('connections.check.results')} look="short" isInCard columns={[{ id: 'action', name: t('connections.check.column.action'), className: '@md:w-2/5' }, { id: 'result', name: t('connections.check.column.result') }, { id: 'took', name: t('connections.check.column.took'), className: '@md:w-24' }]}>
            {rows.map((one) => (
              <Row key={`${one.kind} ${one.name}`} data-result={`${one.kind} ${one.name}`}>
                <RowName>
                  {visible(nameOf(texts, app, one))}
                  {one.kind in KINDS && <span className="block text-secondary">{t(KINDS[one.kind as keyof typeof KINDS])}</span>}
                </RowName>
                <Cell>
                  <OneResult result={one} of={of} asks={asks} />
                </Cell>
                <Cell of="took" className="@md:whitespace-nowrap">
                  {one.ms === null ? null : lengthIn(language, one.ms)}
                </Cell>
              </Row>
            ))}
          </Table>
        </>
      )}
      {!goesOn && now && <Files of={of} check={last.id} hasDifferences={counts.differs > 0} />}
    </section>
  )
}

function OneResult({ result, of: { app }, asks }: { result: Result; of: OfCheck; asks: CanCheck['asks'] }) {
  const texts = useTexts()
  const { t } = texts
  const { state, differences } = result
  const why = whyWords(texts, app, asks, result)
  return (
    <>
      <Pill tone={TONES[state]}>{t(`connections.check.state.${state}`)}</Pill> {why !== null && <span className="text-secondary">{why}</span>}
      {differences.length > 0 && (
        <ul className="mt-1 space-y-1">
          {differences.map((one, index) => (
            <li key={index}>
              {differenceWords(texts, one)}
              {one.line !== null && <code className="block font-mono text-mono-ui text-secondary wrap-anywhere">{visible(one.line)}</code>}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

type Asked = { file: 'report' | 'test'; state: 'asks' | 'saved' | ReturnType<typeof failureOf> }

function Files({ of: { area, connection }, check, hasDifferences }: { of: OfCheck; check: string; hasDifferences: boolean }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [asked, setAsked] = useState<Asked | null>(null)
  const save = async (file: Asked['file']): Promise<void> => {
    setAsked({ file, state: 'asks' })
    try {
      const files: Answer<'connections.check.files'> = await client('connections.check.files', { params: { area, connection, check } })
      const one = files[file]
      if (one) saveText(one.name, one.text)
      setAsked({ file, state: 'saved' })
    } catch (error) {
      setAsked({ file, state: failureOf(error) })
    }
  }
  const state = asked?.state
  return (
    <div className="space-y-3 px-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={state === 'asks'} onClick={() => void save('report')}>
          {t('connections.check.save')}
        </Button>
        {hasDifferences && (
          <Button disabled={state === 'asks'} onClick={() => void save('test')}>
            {t('connections.check.save.test')}
          </Button>
        )}
        <p className="text-secondary">{t('connections.check.save.what')}</p>
      </div>
      <Said when={asked} className="empty:hidden">
        {state === 'saved' ? t('connections.check.saved') : null}
      </Said>
      {state instanceof Lost ? (
        <div role="alert">
          <Notice kind="bad">{t('connections.check.save.lost')}</Notice>
        </div>
      ) : (
        typeof state === 'object' && <ErrorNotice error={state} />
      )}
    </div>
  )
}
