/** Which model answers questions about runs, and what the answers of a day may cost: the setting `runQuestions` of the area. */
import type { Answer } from '../../api/client.ts'
import { ModelAndMoney } from '../../settings/pages/ModelAndMoney.tsx'
import type { Shown } from '../../state/console.tsx'

export function AskSettings({ area, known }: { area: string; known: Shown<Answer<'run_questions.list'>> }) {
  const { model, money, change, roles } = known.data!
  return (
    <ModelAndMoney
      area={area}
      setting="runQuestions"
      titleKey="runs.ask.change.title"
      moneyHintKey="runs.ask.change.money.hint"
      model={model}
      money={money}
      change={change}
      roles={roles}
      at={known.at}
      refresh={() => void known.refresh()}
    />
  )
}
