/**
 * SpecWorkflowBar — a spec's workflow and approval gates on its page (E5-2, KR-67 / KR-68).
 *
 * Shows the flow (Requirements-First, Design-First with its design level, Bugfix) and each
 * document as a step: approved, waiting for approval (with the Approve button) or locked until
 * the step before it is approved. An approved step can be reopened for changes.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleDot, Lock, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { currentPhase, flowPhases, isGatedFlow, type SpecWorkflowState } from '@nexgile/shared/specs/flows'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/shared/specs/types'
import { useRoleAllows } from '@/host'

type StepState = 'approved' | 'current' | 'locked'

export interface SpecWorkflowBarProps {
  workflow: SpecWorkflowState
  /** Whether each document exists (Approve needs the current one written) */
  docExists: (kind: SpecDocKind) => boolean
  /** Whether a document still has blanks of the template in it: nobody wrote it to its end, so there is nothing to approve */
  docUnfinished?: (kind: SpecDocKind) => boolean
  busy?: boolean
  onApprove: (phase: SpecDocKind) => void
  onReopen: (phase: SpecDocKind) => void
  onSelect?: (phase: SpecDocKind) => void
}

function flowLabelKey(flow: SpecWorkflowState['flow']): string {
  switch (flow) {
    case 'design-first': return 'specs.flow.designFirst'
    case 'bugfix': return 'specs.flow.bugfix'
    case 'quick': return 'specs.flow.quick'
    default: return 'specs.flow.requirementsFirst'
  }
}

export function SpecWorkflowBar({ workflow, docExists, docUnfinished, busy, onApprove, onReopen, onSelect }: SpecWorkflowBarProps) {
  const { t } = useTranslation()
  const mayApprove = useRoleAllows('specs:approvePhase')
  const mayReopen = useRoleAllows('specs:reopenPhase')
  const gated = isGatedFlow(workflow.flow)
  const current = currentPhase(workflow)
  const phases = flowPhases(workflow.flow)
  const stateOf = (phase: SpecDocKind): StepState =>
    workflow.approvals[phase] ? 'approved' : phase === current ? 'current' : 'locked'
  const flowName = t(flowLabelKey(workflow.flow))
  const level = workflow.flow === 'design-first' && workflow.designLevel
    ? t(workflow.designLevel === 'low-level' ? 'specs.designLevel.lowLevel' : 'specs.designLevel.highLevel')
    : null

  return (
    <div
      className="rounded-lg bg-background px-4 py-3 shadow-minimal"
      data-testid="spec-workflow"
      data-flow={workflow.flow}
      data-current-phase={current ?? ''}
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="text-sm font-medium">
          {flowName}
          {level && <span className="font-normal text-secondary"> · {level}</span>}
        </div>
        <div className="text-xs text-tertiary" data-workflow-status>
          {!gated
            ? t('specs.workflow.noGates')
            : current
              ? t(docUnfinished?.(current) ? 'specs.workflow.unfinished' : 'specs.workflow.waiting', { file: SPEC_DOC_FILE_NAMES[current] })
              : t('specs.workflow.allApproved')}
        </div>
      </div>
      <ol className="flex flex-col gap-1.5 sm:flex-row sm:items-stretch">
        {phases.map((phase, index) => {
          const state = gated ? stateOf(phase) : 'approved'
          const file = SPEC_DOC_FILE_NAMES[phase]
          const written = docExists(phase)
          const unfinished = written && docUnfinished?.(phase) === true
          return (
            <li
              key={phase}
              className={cn(
                'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-2 text-sm',
                state === 'current' ? 'bg-accent-tint' : 'bg-fill-hover/40',
              )}
              data-workflow-phase={phase}
              data-state={state}
            >
              <span className="shrink-0 text-tertiary tabular-nums">{index + 1}.</span>
              {state === 'approved'
                ? <Check className="size-4 shrink-0 text-success" aria-hidden />
                : state === 'current'
                  ? <CircleDot className="size-4 shrink-0 text-accent" aria-hidden />
                  : <Lock className="size-4 shrink-0 text-tertiary" aria-hidden />}
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left hover:underline"
                onClick={() => onSelect?.(phase)}
              >
                {file}
                <span className="sr-only">
                  {' '}
                  {t(state === 'approved' ? 'specs.workflow.approved' : state === 'current' ? 'specs.workflow.current' : 'specs.workflow.locked')}
                </span>
              </button>
              {gated && state === 'current' && mayApprove && (
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={busy || !written || unfinished}
                  title={!written ? t('specs.workflow.notWritten', { file }) : unfinished ? t('specs.workflow.unfinished', { file }) : undefined}
                  aria-label={t('specs.workflow.approve', { file })}
                  onClick={() => onApprove(phase)}
                >
                  {t('specs.workflow.approveShort')}
                </Button>
              )}
              {gated && state === 'approved' && mayReopen && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={t('specs.workflow.reopen', { file })}
                  title={t('specs.workflow.reopen', { file })}
                  onClick={() => onReopen(phase)}
                >
                  <RotateCcw className="size-3.5" aria-hidden />
                </Button>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
