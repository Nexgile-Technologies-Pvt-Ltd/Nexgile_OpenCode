/** Why a run waits: a budget of the area is used up. Few runs do, so the words about budgets come when one does. */
import type { BudgetTold } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { toldSentence } from '../budget.ts'
import type { Times } from '../times.ts'

export interface HeldByBudgetProps {
  budget: BudgetTold
  /** Whoever reads it has started the run. */
  isTheirs: boolean
  times: Times
}

export function HeldByBudget({ budget, isTheirs, times }: HeldByBudgetProps) {
  const texts = useTexts()
  return <Notice title={texts.t(budget.isCall ? 'runs.head.budget.call' : 'runs.head.budget')}>{toldSentence(texts, budget, { does: 'waits', isTheirs, moment: times.moment })}</Notice>
}
