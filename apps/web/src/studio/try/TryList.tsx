/** The tries of a project of the last 30 days, the newest first (STU-10), older ones after a press. Those that were started together stand in one line. */
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { StudioTry } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, MoreButton, Problem } from '../changes/parts'
import type { Pages } from '../changes/use-pages'
import { dollars } from '../runtimes/runtime-words'
import { Section } from './parts'
import { whoWords } from '../who'
import type { TryPlace } from './place'
import { thingOf } from './start'
import { TRY_STATES } from './words'

/** Groups in the order of the list. The tries of one stand in the order of their models. */
export function groupsOf(tries: readonly StudioTry[]): StudioTry[][] {
  const groups = new Map<string, StudioTry[]>()
  for (const one of tries) groups.set(one.group, [one, ...(groups.get(one.group) ?? [])])
  return [...groups.values()]
}

export function TryList({ tries, model, hrefOf, onMove }: { tries: Pick<Pages<StudioTry>, 'items' | 'more' | 'reading' | 'readMore' | 'error' | 'again'>; model: PackageModel; hrefOf(to: Partial<TryPlace>): string; onMove(): void }) {
  const { t } = useTranslation()
  const groups = groupsOf(tries.items ?? [])
  return (
    <Section title={t('studio.try.list.title')} name="list">
      {groups.length === 0 && <p className="text-secondary" data-no-tries="">{t('studio.try.list.none')}</p>}
      {groups.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {groups.map((group) => {
            const [first] = group as [StudioTry, ...StudioTry[]]
            const cost = group.reduce((sum, { costUsd }) => sum + Number(costUsd ?? 0), 0)
            return (
              <li key={first.group} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border p-3" data-try-line={first.id} data-try-state={first.state}>
                <h3 dir="auto" className="wrap-anywhere"><ShellLink href={hrefOf({ open: first.id })} onClick={onMove} className={LINK.replace('text-label-sm ', '')}>{thingOf(model, first.start)?.title ?? first.start.id}</ShellLink></h3>
                <p className="text-label-sm text-secondary wrap-anywhere">
                  {t(first.startedBy?.name ? 'studio.try.page.about' : 'studio.try.page.aboutSomebody', { version: first.version, runtime: first.runtime.name, area: first.area, name: whoWords(t, first.startedBy, ''), time: formatDateTime(first.startedAt) })}
                </p>
                <p className="text-label-sm">
                  {group.map(({ id, state, model: role }) => (group.length === 1 ? t(TRY_STATES[state]) : t('studio.tests.value.named', { name: role ?? t('studio.try.models.asPackage'), value: t(TRY_STATES[state]) }))).join(', ')}
                  {cost > 0 && <span className="text-secondary"> {t('studio.try.list.cost', { cost: dollars(cost) })}</span>}
                  {first.pins > 0 && <span className="text-secondary" data-line-pins={first.pins}> {t('studio.try.pins.beganWith', { count: first.pins })}</span>}
                </p>
              </li>
            )
          })}
        </ul>
      )}
      {tries.more && tries.error === null && <MoreButton onMore={tries.readMore} reading={tries.reading} className="self-start" data-more-tries="">{t('studio.try.list.more')}</MoreButton>}
      {tries.error !== null && <Problem error={tries.error} onRetry={tries.again} />}
    </Section>
  )
}
