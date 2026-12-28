/** What the models of a run have cost, as a sentence. Nothing for a run without a cost. */
import { useTexts } from '../../state/console.tsx'

export function Cost({ usd }: { usd: string }) {
  const { t, language } = useTexts()
  if (Number(usd) === 0) return null
  const amount = new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'currency', currency: 'USD', currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(usd))
  return <p>{t('runs.cost', { amount })}</p>
}
