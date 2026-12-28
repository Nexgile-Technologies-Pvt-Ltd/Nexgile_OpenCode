/**
 * The lower part of a spec's header: one quiet line (where the spec stands, its flow, its type and the features it
 * changes) and its steps in the flow's order, Requirements, Design, Tasks and at the end Build. A step is the way to its
 * document, and Build the way to the plan with its stories, tickets and agents.
 *
 * `WorkflowBar` fills the steps with what each one waits for and what the person may do there. `PlainSteps` is the same
 * header without that: while the approvals are read, for somebody with a part of the project (who does not read them),
 * and for a Quick spec, which has none.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { ShellLink } from '../components/parts'
import { DOCUMENT_NAME_KEYS, type Words } from '../phase'
import './spec-steps.css'

/** The page of the spec's plan, and whether it is the one on the screen. */
export interface PlanPlace {
  href: string
  current: boolean
}

export function SpecLine({ id, flow, status, details, action }: {
  id: string
  /** The flow's words, already translated. */
  flow: string
  /** Null while it is read. */
  status: Words | null
  /** The type and the features: `div`s with a `dt` and a `dd`. */
  details?: ReactNode
  action?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="spec-line">
      <p data-workflow-status="" aria-busy={status ? undefined : true}>
        {status ? t(status.key, status.values) : <span aria-hidden="true" className="inline-block h-3 w-40 animate-pulse rounded bg-foreground/[0.08]" />}
      </p>
      <h2 id={id}>{flow}</h2>
      {details && <dl>{details}</dl>}
      {action}
    </div>
  )
}

export function Step({ number, name, state, href, current, done, link, children, ...attributes }: {
  number: number
  name: string
  /** What a screen reader hears after the name. */
  state?: string
  /** Without it the name is no link: the line of the phases under the bar leads there (PGE-2). */
  href: string | undefined
  current: boolean
  done: boolean
  /** More for the link: what it is called in a test, and the file behind it. */
  link?: Record<`data-${string}`, string> & { title?: string }
  children?: ReactNode
} & Record<`data-${string}`, string | number | undefined>) {
  const words = (
    <>
      <span aria-hidden="true">{done ? <Check /> : number}</span>
      <b>
        {name}
        {state && <span className="sr-only"> {state}</span>}
      </b>
    </>
  )
  return (
    <li {...attributes} data-done={done ? '' : undefined} data-open-step={current && href !== undefined ? '' : undefined}>
      {href === undefined ? <p className="spec-step-name" data-current={current ? '' : undefined}>{words}</p> : <ShellLink href={href} aria-current={current ? 'page' : undefined} {...link}>{words}</ShellLink>}
      {children && <div className="spec-step-more">{children}</div>}
    </li>
  )
}

export function StepList({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return <ol className="spec-steps" aria-label={t('specs.approvals.stepsLabel')}>{children}</ol>
}

/** The last step while the documents are not all approved, and for a spec without approvals. */
export function PlanStep({ number, plan }: { number: number; plan: PlanPlace }) {
  const { t } = useTranslation()
  return (
    <Step number={number} name={t('specs.approvals.build.name')} href={plan.href} current={plan.current} done={false} link={{ 'data-plan-tab-link': '' }}>
      <p>{t('specs.approvals.build.plan')}</p>
    </Step>
  )
}

export function PlainSteps({ kinds, approved = {}, shown, hrefOf, fileOf, plan }: {
  /** The documents of the flow the spec has, in its order. */
  kinds: readonly SpecDocKind[]
  /** What the spec itself says is approved. */
  approved?: Partial<Record<SpecDocKind, unknown>>
  shown?: SpecDocKind | null
  hrefOf(kind: SpecDocKind): string
  fileOf(kind: SpecDocKind): string
  plan?: PlanPlace | null
}) {
  const { t } = useTranslation()
  if (kinds.length === 0) return null
  return (
    <StepList>
      {kinds.map((kind, index) => (
        <Step
          key={kind}
          number={index + 1}
          name={t(DOCUMENT_NAME_KEYS[kind])}
          state={approved[kind] ? t('specs.approvals.state.approved') : undefined}
          href={hrefOf(kind)}
          current={kind === shown}
          done={Boolean(approved[kind])}
          link={{ 'data-document-tab': kind, title: fileOf(kind) }}
        />
      ))}
      {plan && <PlanStep number={kinds.length + 1} plan={plan} />}
    </StepList>
  )
}
