/** `areas/<area>/inbox/classes`: the cases and files of the area for which somebody wants a lower class, the newest first. A second person decides each of them. */
import type { AreaOfMe } from '../pages/index.ts'
import { nameOfRun } from '../runs/name.ts'
import { useTimes } from '../runs/pages/useTimes.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { DecideAboutClass } from './DecideAboutClass.tsx'
import { Asked } from './RunClass.tsx'
import { useHeld } from './use-held.ts'

export function ClassQuestions({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const known = useAnswer('class_changes.list', { params: { area: area.id } })
  const changes = known.data?.changes ?? []
  const shown = useHeld(changes)
  const times = useTimes(changes.at(-1)?.asked.at, changes[0]?.asked.at)
  return (
    <Page title={t('classes.questions')} known={known}>
      <p className="mb-4 max-w-3xl text-label text-secondary">{t(changes.length === 0 ? 'classes.questions.none' : 'classes.questions.more')}{known.data?.more && ` ${t('classes.questions.newest', { count: changes.length })}`}</p>
      <ul className="max-w-3xl space-y-3 text-label">
        {shown.map(({ change, ...held }) => (
          <li key={change.id} data-change={change.id} className="space-y-2 rounded-lg border bg-paper px-4 py-3">
            <Link to={areaPath(area.id, 'runs', change.run)} className="font-medium underline underline-offset-2">{visible(nameOfRun(change))}</Link>
            <Asked change={change} times={times} />
            {change.may.length > 0 ? <DecideAboutClass area={area.id} change={change} {...held} at={known.at} refresh={() => void known.refresh()} heading={() => document.querySelector<HTMLElement>('main h1')} /> : <p className="text-secondary">{t('classes.questions.others')}</p>}
          </li>
        ))}
      </ul>
    </Page>
  )
}
