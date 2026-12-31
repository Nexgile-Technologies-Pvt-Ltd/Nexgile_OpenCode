/**
 * `areas/<area>/programs/guard`: guardrails as a service (GRD-6, docs/agents/checks-for-programs.md). A program with a model of its own asks before and after: ready code for each
 * kind of question, what can come back, how often programs have asked today, and the policies of the area that they name.
 */
import { type ReactNode, useId, useState } from 'react'
import {
  GUARD_EXAMPLE_KINDS, GUARD_EXAMPLE_WAYS, GUARD_IN_FRONT, guardAnswer, guardExample, type GuardExampleKind, type GuardExampleWay, guardInFront, guardRequest, isProgramLibrary, PROGRAM_LIBRARY_NAMES,
} from '@nexgile/agent-spec/program-libraries'
import type { Answer } from '../../api/client.ts'
import { useSend } from '../../inbox/use-send.ts'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Said } from '../../ui/Voice.tsx'
import { guardPath, type Policy, RESULTS, settingOf, TONES } from '../words.ts'
import { Policies } from './Policies.tsx'
import { UsedToday } from './Used.tsx'

/** Of an example, as a program would write it: the same in every language. */
const CALL = 'pay(amount=4800, to="AT61…3201")'
const CARD = 'min-w-0 space-y-3 rounded-lg border bg-paper p-4'
const CODE = 'rounded-md border px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere [font-variant-ligatures:none]'

const SAYS = { gone: 'guard.said.gone', waits: 'changes.said.waits' } as const

export const mayMakePolicies = (area: AreaOfMe): boolean => isHere({ feature: 'settings' }, area) && maySee({ needs: 'settings.set' }, area.roles)

export function Guard({ area, me }: { area: AreaOfMe; me: { id: string } }) {
  const { t } = useTexts()
  const known = useAnswer('guard.policies', { params: { area: area.id } })
  const use = useAnswer('guard.use', { params: { area: area.id }, query: {} }, { every: 30_000 })
  const { address } = useConsole()
  const policies = known.data?.policies
  const said = SAYS[address.query().get('said') as keyof typeof SAYS]
  return (
    <Page title={t('guard.title')} known={known} above={<Back to={areaPath(area.id, 'programs')}>{t('programs.title')}</Back>}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('guard.what')}</p>
      <Said isAnswer className="mb-4 max-w-4xl empty:hidden">{said && <Notice kind="good">{t(said)}</Notice>}</Said>
      {policies && (
        <div className="grid max-w-7xl items-start gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
          <div className="grid min-w-0 gap-6">
            <Ask area={area} policies={policies} refresh={use.refresh} />
            {mayMakePolicies(area) ? <Changeable area={area} me={me} policies={policies} refresh={() => void known.refresh()} /> : <Policies area={area} policies={policies} waiting={0} mayMake={false} />}
          </div>
          <div className="grid min-w-0 gap-6">
            <CanComeBack />
            <ToolCall />
            {use.data && <UsedToday area={area} use={use.data} />}
          </div>
        </div>
      )}
    </Page>
  )
}

export const Back = ({ to, children }: { to: string; children: ReactNode }) => (
  <p className="mb-3">
    <Link to={to} className="inline-flex min-h-6 items-center gap-1.5 text-label text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {children}
    </Link>
  </p>
)

/** Whoever makes policies hears too what waits for another administrator. */
function Changeable({ area, me, policies, refresh }: { area: AreaOfMe; me: { id: string }; policies: readonly Policy[]; refresh(): void }) {
  const { shared } = useSettings(area, me, refresh)
  return <Policies area={area} policies={policies} waiting={shared.proposals.filter(({ name }) => name.startsWith(settingOf(''))).length} mayMake />
}

/** The request, what comes back, and the same in each language. What is chosen stands in the address. */
function Ask({ area, policies, refresh }: { area: AreaOfMe; policies: readonly Policy[]; refresh(): Promise<void> }) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const query = address.query()
  const kind = GUARD_EXAMPLE_KINDS.find((one) => one === query.get('kind')) ?? 'prompt'
  const asked = query.get('in')
  const way: GuardExampleWay = isProgramLibrary(asked) ? asked : 'curl'
  const isInFront = query.get('in') === 'front'
  const named = policies.find(({ name }) => name === query.get('policy')) ?? policies[0]
  const go = (to: { kind?: GuardExampleKind; in?: GuardExampleWay | 'front'; policy?: string }): void => {
    const next = new URLSearchParams({ kind, in: isInFront ? 'front' : way, ...(named && { policy: named.name }), ...to })
    address.go(`${guardPath(area.id)}?${next.toString()}`, { replace: true })
  }
  const of = { area: area.id, policy: named?.name ?? 'shop', address: (globalThis.location.origin + address.base).replace(/\/$/, '') }
  const code = isInFront ? guardInFront(of) : guardExample(way, kind, of)
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="sr-only">
        {t('guard.ask')}
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segments label={t('guard.ask.kind')} field="kind" chosen={isInFront ? null : kind} options={GUARD_EXAMPLE_KINDS.map((one) => ({ id: one, name: t(`guard.kind.${one}`) }))} onChoose={(one) => go({ kind: one, in: way })} />
        {policies.length > 0 && (
          <select aria-label={t('guard.ask.policy')} value={named!.name} onChange={(event) => go({ policy: event.target.value })} className={`${FIELD} sm:w-auto sm:max-w-72`}>
            {policies.map((one) => (
              <option key={one.name} value={one.name}>
                {t('guard.ask.policy.one', { name: one.name, version: String(one.version) })}
              </option>
            ))}
          </select>
        )}
      </div>
      {isInFront && <p className="text-label">{t('guard.front.what')}</p>}
      <CopyText key={`${isInFront ? 'front' : `${way} ${kind}`}`} isGrey text={code.trimEnd()} name={isInFront ? t('guard.front') : t('guard.ask.code', { language: nameOf(way) })} label={t('guard.copy')} copied="guard.copied" notCopied="guard.notCopied" />
      {isInFront ? (
        <p className="text-label text-secondary">
          {t('guard.front.then', { address: GUARD_IN_FRONT.listens })}
          <br />
          <a href={GUARD_IN_FRONT.program} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">{t('guard.front.program')}</a>
        </p>
      ) : (
        <ComesBack key={`${kind} ${named?.name}`} area={area} kind={kind} policy={named} refresh={refresh} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-3">
        <Segments label={t('guard.ask.language')} field="language" chosen={isInFront ? null : way} options={GUARD_EXAMPLE_WAYS.map((one) => ({ id: one, name: nameOf(one) }))} onChoose={(one) => go({ in: one })} />
        <Button aria-pressed={isInFront} className={isInFront ? 'bg-accent-tint' : ''} onClick={() => go({ in: isInFront ? 'curl' : 'front' })}>
          {t('guard.front')}
        </Button>
      </div>
    </section>
  )
}
const nameOf = (way: GuardExampleWay): string => (way === 'curl' ? 'cURL' : PROGRAM_LIBRARY_NAMES[way])

type Came = Answer<'guard.ask'>
/** An answer as an example, until somebody sends the request that stands above it: then what this policy makes of it. */
function ComesBack({ area, kind, policy, refresh }: { area: AreaOfMe; kind: GuardExampleKind; policy: Policy | undefined; refresh(): Promise<void> }) {
  const { client, texts: { t } } = useConsole()
  const id = useId()
  const [came, setCame] = useState<Came | null>(null)
  const { state, send } = useSend(async () => {})
  const mayTry = policy !== undefined && maySee({ needs: 'guard.ask' }, area.roles)
  const shown = came ?? guardAnswer(kind, policy)
  return (
    <div className="space-y-2">
      <h3 id={id} className="text-label font-medium">
        {t(came ? 'guard.answer.now' : 'guard.answer')}
      </h3>
      <pre aria-labelledby={id} role="group" className={`${CODE} bg-paper`}>
        <code>{answerText(shown)}</code>
      </pre>
      {mayTry && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={state.kind === 'sends'}
            onClick={() =>
              void send(
                () => client('guard.ask', { params: { area: area.id }, body: guardRequest(kind, policy.name) as never }),
                (answer) => {
                  setCame(answer)
                  void refresh()
                },
              )
            }
          >
            {t('guard.try')}
          </Button>
          <span className="text-label text-secondary">{t('guard.try.more')}</span>
        </div>
      )}
      <Said className="sr-only">{came && t('guard.try.done', { result: t(`guard.result.${came.result}`) })}</Said>
      {state.kind === 'error' && <ErrorNotice error={state.error} />}
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && <p className="text-label font-medium text-destructive">{t('guard.try.lost')}</p>}
      </div>
    </div>
  )
}

/** Short enough to be read: what is empty is left out, and a number that nobody types is cut. */
export function answerText(answer: object): string {
  const cut = (value: unknown): unknown => (typeof value === 'string' && /^(map|ask)[_.]\S{14,}$/.test(value) ? `${value.slice(0, 9)}…` : value)
  const isEmpty = (value: unknown): boolean => value === null || (Array.isArray(value) && value.length === 0)
  const lines = Object.entries(answer).filter(([, value]) => !isEmpty(value)).map(([name, value]) => {
    if (name === 'found') return `"found": [\n${(value as object[]).map((one) => `    ${oneLine(one, isEmpty)}`).join(',\n')} ]`
    return `"${name}": ${typeof value === 'object' ? oneLine(Object.fromEntries(Object.entries(value as object).map(([key, one]) => [key, cut(one)])), isEmpty, Array.isArray(value)) : JSON.stringify(cut(value))}`
  })
  return `{ ${lines.join(',\n  ')} }`
}
const oneLine = (value: object, isEmpty: (value: unknown) => boolean, isList = false): string =>
  isList ? JSON.stringify(Object.values(value)) : JSON.stringify(Object.fromEntries(Object.entries(value).filter(([, one]) => !isEmpty(one))))

function CanComeBack() {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-label-lg font-semibold">
        {t('guard.back')}
      </h2>
      <dl className="divide-y divide-subtle text-label">
        {RESULTS.map((result) => (
          <div key={result} className="grid gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <dt>
              <Pill tone={TONES[result]}>{t(`guard.result.${result}`)}</Pill>
            </dt>
            <dd>{t(`guard.back.${result}`)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function ToolCall() {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-label-lg font-semibold">
        {t('guard.toolCall')}
      </h2>
      <p className={`${CODE} bg-fill-selected`}>{CALL}</p>
      <p className="flex flex-wrap items-baseline gap-2 text-label">
        <Pill tone={TONES.ask_a_person}>{t('guard.result.ask_a_person')}</Pill>
        <span>{t('guard.toolCall.why')}</span>
      </p>
      <p className="text-label text-secondary">{t('guard.toolCall.more')}</p>
    </section>
  )
}

/** On the page "For programs": the way to this one. */
export function GuardCard({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-label-lg font-semibold">
        <Link to={guardPath(area.id)} className="text-link underline underline-offset-2 hover:no-underline">
          {t('guard.title')}
        </Link>
      </h2>
      <p className="text-label text-secondary">{t('guard.what')}</p>
    </section>
  )
}
