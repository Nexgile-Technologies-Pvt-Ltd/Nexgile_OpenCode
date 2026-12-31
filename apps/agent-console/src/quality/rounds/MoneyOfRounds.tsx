/** What all rounds of the area together may cost on a day, and what is left of it. An administrator changes it here (`ChangeMoney.tsx`). */
import { useId } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import type { Look } from './words.ts'

const CHANGE = { path: 'quality/rounds/money', load: async () => (await withLateTexts(import('./ChangeMoney.tsx'), 'agents.stop', 'alerts', 'budgets', 'changes', 'inbox.problem', 'quality', 'rounds', 'setting', 'severity', 'tries.why')).ChangeMoneyOfRounds }

interface MoneyProps {
  area: AreaOfMe
  me: { id: string }
  money: Look['money']
  /** Asks for the numbers of the page anew. */
  refresh(): Promise<void>
}

export function MoneyOfRounds({ area, me, money, refresh }: MoneyProps) {
  const { t, language } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} data-money className="min-w-0 rounded-lg border bg-paper px-4 py-3.5">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('rounds.money')}
      </h2>
      <p className="text-label">{t('rounds.money.of', { limit: dollarsIn(language, money.limit), left: dollarsIn(language, money.left) })}</p>
      <p className="text-label text-secondary">{t('rounds.money.apart')}</p>
      {isHere({ feature: 'settings' }, area) && maySee({ needs: 'settings.set' }, area.roles) && <OpenPage page={CHANGE} area={area} me={me} refresh={refresh} />}
    </section>
  )
}
