/** What the settings of a database say, for whoever may not change it here. */
import { CardHead } from '../../connections/pages/Frame.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { choiceWords, fieldWords, wayWords } from '../../http-services/words.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { databaseField, databaseWay } from '../words.ts'

export function DatabaseShown({ held: { settings, test } }: { held: Pick<Held, 'settings' | 'test'> }) {
  const { t } = useTexts()
  const system = String(settings.system ?? '')
  const lines = Object.entries(settings).map(([name, value]): [string, string] => {
    if (name === 'system') return [t('database.field.system'), visible(String(value))]
    if (name === 'sign_in') {
      const words = (databaseWay(system, String(value)) ?? wayWords(String(value))).label
      return [t('database.signIn'), words ? t(words) : visible(String(value))]
    }
    const [label, choice] = [(databaseField(system, name) ?? fieldWords(name)).label, choiceWords(name, String(value))]
    return [label ? t(label) : visible(name), choice ? t(choice) : visible(String(value))]
  })
  return (
    <section className="space-y-3 rounded-lg border bg-paper p-4" aria-labelledby="where">
      <CardHead id="where">{t('connect.where')}</CardHead>
      <dl className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
        {[...lines, ...(test ? [[t('connect.test'), t('connect.yes')] as [string, string]] : [])].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-label text-secondary">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
