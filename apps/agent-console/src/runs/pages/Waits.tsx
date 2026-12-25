import type { Answer } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'

type Run = Answer<'runs.list'>['runs'][number]

/** Whom a run waits for: `Waits for “finance lead” or Ada since 4 Dec 2026, 10:02`. */
export function Waits({ waitsFor, since }: { waitsFor: Run['waitsFor']; since(at: string): string }) {
  const { t, language } = useTexts()
  if (waitsFor.length === 0) return null
  const either = new Intl.ListFormat(language, { type: 'disjunction' })
  return (
    <ul className="text-label">
      {[...Map.groupBy(waitsFor, ({ id }) => id).values()].map((asked) => {
        const who = asked.flatMap(({ role, people }) => (role === null ? people : [t('runs.quoted', { text: role.replaceAll('-', ' ') })]))
        const { id, about, since: at } = asked[0]!
        return <li key={id}>{t(about === 'approval' ? 'runs.waits.approval' : 'runs.waits.question', { who: either.format([...new Set(who)]), since: since(at) })}</li>
      })}
    </ul>
  )
}
