/**
 * `runs/<run>/actions/<receipt>`: one action of a run, for the person who asks whether it can be taken back. It says what was done and with
 * which values, what would take it back, and who has done so. Taking it back is an action of its own that happens once: the page never says
 * that it happened before the Runtime does.
 */
import { useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { CaseLine, Section } from '../../inbox/pages/parts.tsx'
import { LongText, OutsideBox, Values } from '../../inbox/pages/Values.tsx'
import { isBlocked, useSend, type Sending } from '../../inbox/use-send.ts'
import { toolName } from '../../inbox/tool-name.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Times } from '../times.ts'
import { problemKey } from '../words.ts'
import { useTimes } from './useTimes.ts'

type Action = Answer<'actions.get'>
type Refusal = NonNullable<Answer<'actions.undo'>['problem']>

/** Another operator can be faster. */
const EVERY_MS = 5000
/** The business system answers in its own time, and the checks before it ask it too. */
const LONGEST_MS = 90_000

export function ActionPage({ area, receipt }: { area: AreaOfMe; receipt: string }) {
  const { t } = useTexts()
  const known = useAnswer('actions.get', { params: { area: area.id, action: receipt } }, { every: EVERY_MS })
  const view = known.data
  const times = useTimes(view?.run.createdAt, view?.undone?.at ?? view?.at)
  return (
    <Page title={view ? t('undo.title', { action: toolName(view.names, 'action', view.action) }) : t('undo.one')} known={known}>
      {view && (
        <div className="max-w-3xl space-y-6">
          <Standing area={area.id} view={view} times={times} />
          <div className="text-label">
            <CaseLine area={area} run={view.run} />
          </div>
          <Done view={view} times={times} />
          {view.undo && !view.undone && <TakeBack area={area.id} view={view} undo={view.undo} at={known.at} refresh={known.refresh} times={times} />}
          <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
          <p className="border-t border-subtle pt-4">
            <Link to={areaPath(area.id, 'runs', view.run.id)} className="underline underline-offset-2">
              {t('undo.toRun')}
            </Link>
          </p>
        </div>
      )}
    </Page>
  )
}

/** How it stands, before everything else. It is read out when it changes under the eyes. */
function Standing({ area, view, times }: { area: string; view: Action; times: Times }) {
  const { t } = useTexts()
  const { undone, approval, why } = view
  const to = (text: TextKey, ...parts: string[]) => (
    <p className="mt-1">
      <Link to={areaPath(area, 'inbox', ...parts)} className="font-medium underline underline-offset-2">
        {t(text)}
      </Link>
    </p>
  )
  const stand = () => {
    if (undone) {
      const who = undone.person === null ? t('shell.somebody') : visible(undone.person)
      if (undone.state === 'done') return <Notice kind="good" title={t('undo.undone', { who, at: times.moment(undone.at) })} />
      if (undone.state !== 'unknown')
        return (
          <Notice title={t('undo.goesOn', { who })}>
            <p>{t('undo.goesOn.more')}</p>
          </Notice>
        )
      return (
        <Notice kind="bad" title={t('undo.unknown', { who })}>
          {to('undo.toUnknown', 'unknown', undone.id)}
        </Notice>
      )
    }
    if (why)
      return (
        <Notice title={t('undo.cannot')}>
          <p>{t(why.reason === 'missing_field' && view.values === 'deleted' ? 'undo.why.deleted' : `undo.why.${why.reason}`)}</p>
          {why.reason === 'missing_field' && view.values === 'shown' && <p className="break-words text-secondary">{visible(why.message)}</p>}
          {why.reason === 'unknown' && to('undo.toUnknown', 'unknown', view.id)}
        </Notice>
      )
    if (approval && approval.state !== 'withdrawn' && approval.state !== 'used')
      return (
        <Notice kind={approval.state === 'given' ? 'good' : 'info'} title={t(`undo.approval.${approval.state}`)}>
          <p>{t(`undo.approval.${approval.state}.more`)}</p>
          {to('undo.toApproval', approval.id)}
        </Notice>
      )
    return <p className="font-medium">{t('undo.can')}</p>
  }
  return <Said isAside>{stand()}</Said>
}

function Done({ view, times }: { view: Action; times: Times }) {
  const { t } = useTexts()
  const action = toolName(view.names, 'action', view.action)
  return (
    <Section title={t('undo.did')}>
      <p className="mb-2 text-label break-words">
        {t(view.state === 'done' ? 'undo.did.at' : 'undo.did.notDone', { action, at: times.moment(view.at) })} {t('undo.did.receipt')} <code className="font-mono text-mono-ui break-all">{view.id}</code>
      </p>
      {view.values === 'deleted' ? (
        <Notice>{t('runs.values.deleted')}</Notice>
      ) : (
        <div className="space-y-3">
          <OutsideBox source={t('inbox.input.source', { action })} note={t('inbox.fromOutside')}>
            <Values value={view.input} fields={view.inputFields} times={times} />
          </OutsideBox>
          {view.output !== null && view.output !== undefined && (
            <OutsideBox source={t('undo.answer')} note={t('inbox.fromOutside')}>
              <Values value={view.output} fields={view.outputFields} times={times} />
            </OutsideBox>
          )}
        </div>
      )}
    </Section>
  )
}

function TakeBack({ area, view, undo, at, refresh, times }: { area: string; view: Action; undo: NonNullable<Action['undo']>; at: number | null; refresh(): Promise<void>; times: Times }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const action = toolName(view.names, 'action', undo.action)
  const { mayUndo } = view.you
  const isRefused = view.approval?.state === 'refused'

  const takeBack = async (): Promise<void> => {
    setRefusal(null)
    await send(
      () => client('actions.undo', { params: { area, action: view.id } }, { timeoutMs: LONGEST_MS }),
      async (answer) => {
        setRefusal(answer.problem)
        await refresh()
      },
    )
  }
  return (
    <Section title={t('undo.how')}>
      <p className="mb-2">{t('undo.how.more', { action })}</p>
      <OutsideBox source={t('inbox.input.source', { action })} note={t('inbox.fromOutside')}>
        <Values value={undo.input} fields={undo.inputFields} times={times} />
      </OutsideBox>
      <div className="mt-4 space-y-3">
        {mayUndo && !isRefused && (
          <Button look="main" disabled={isBlocked(state, at)} onClick={() => void takeBack()}>
            {t('undo.do', { action })}
          </Button>
        )}
        {!mayUndo && !view.approval && <p className="text-label text-secondary">{t('undo.operators')}</p>}
        <div role="alert" className="space-y-2 empty:hidden">
          {state.kind === 'sends' && <p className="text-label">{t('undo.sends')}</p>}
          {refusal && <Refused refusal={refusal} />}
          <Unsure state={state} at={at} />
        </div>
      </div>
    </Section>
  )
}

function Refused({ refusal: { code, message } }: { refusal: Refusal }) {
  const { t } = useTexts()
  const key = problemKey(code)
  return (
    <Notice kind="bad" title={t('undo.refused')}>
      {key && <p>{t(key)}</p>}
      {/* the words for a stop are meant for an agent */}
      {code !== 'stopped' && <LongText text={message} />}
    </Notice>
  )
}

/** Nobody knows whether the Runtime heard it. To ask again is safe: it happens once. */
function Unsure({ state, at }: { state: Sending; at: number | null }) {
  const { t } = useTexts()
  if (state.kind === 'error') return <ErrorWords error={state.error} />
  if (state.kind !== 'unsure') return null
  return <Notice kind="bad">{t((at ?? 0) > state.since ? 'undo.notHeard' : 'undo.unsure')}</Notice>
}
