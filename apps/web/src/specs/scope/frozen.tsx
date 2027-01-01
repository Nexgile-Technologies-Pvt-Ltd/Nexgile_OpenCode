/**
 * What was decided about requirements where nobody changes it any more (SCP-11): in a frozen release, what it is worth
 * and takes by importance, and in a comparison of two releases, what was decided differently.
 */
import { useTranslation } from 'react-i18next'
import type { ReleaseContents, ReleaseRequirementScope, ReleaseScopeChange, RequirementDecision } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptMost } from '../../shell/kept-place'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { COLUMN_KEYS, columnOf, daysText, decisionText, effortText, requirementName, SCOPE_COLUMNS, titleWords } from './model'

/** Requirements shown before "Show more". */
const SHOWN = 100

/** The requirements of a release by their importance, in the order of its specs and of their texts. */
export function frozenColumns(scope: readonly ReleaseRequirementScope[]) {
  return SCOPE_COLUMNS.map((id) => {
    const items = scope.filter((r) => columnOf(r.importance) === id)
    return { id, items, days: items.reduce((n, r) => n + Math.round((r.days ?? 0) * 100), 0) / 100 }
  }).filter((c) => c.items.length > 0)
}

export function FrozenScope({ contents, documentPath }: { contents: Pick<ReleaseContents, 'requirementScope' | 'specs'>; documentPath(documentId: string): string }) {
  const { t } = useTranslation()
  const [shown, setShown] = useKeptMost('release-scope', SHOWN)
  const scope = contents.requirementScope ?? []
  const specs = new Map(contents.specs.map((s) => [s.id, s.title]))
  return (
    <section aria-label={t('specs.scope.title')} className="flex min-w-0 flex-col gap-4" data-release-scope={scope.length}>
      <p className="text-label-sm text-foreground/70">{t('specs.scope.frozen.intro')}</p>
      {frozenColumns(scope).map((column) => (
        <section key={column.id} className={`${SPECS_PANEL} flex min-w-0 flex-col`} aria-labelledby={`frozen-scope-${column.id}`} data-release-scope-column={column.id}>
          <h3 id={`frozen-scope-${column.id}`} className="border-b border-border px-4 py-2.5 text-label-sm font-semibold">
            {t(COLUMN_KEYS[column.id])} <span className="font-normal text-foreground/70">{t('specs.scope.column.count', { count: column.items.length })} · {t('specs.scope.days', { count: column.days, days: daysText(column.days, formatNumber) })}</span>
          </h3>
          <ul className="divide-y divide-border">
            {column.items.slice(0, shown).map((r) => {
              const facts = [r.value === null ? null : t('specs.scope.value', { value: r.value }), effortText(r.effort, r.days, t, formatNumber)].filter(Boolean).join(' · ')
              return (
                <li key={`${r.documentId} ${r.anchor}`} className="flex min-w-0 flex-col gap-0.5 px-4 py-2.5 text-label-sm" data-release-scope-requirement={r.anchor}>
                  <span className="min-w-0 wrap-anywhere">
                    <ShellLink href={documentPath(r.documentId)} className="font-medium underline-offset-2 hover:underline">{requirementName(r.anchor, t)}</ShellLink>
                    {r.title && <>: <span dir="auto">{titleWords(r.title)}</span></>}
                  </span>
                  <span className="min-w-0 text-foreground/70 wrap-anywhere">
                    <span dir="auto">{specs.get(r.specId) ?? ''}</span>
                    {facts && ` · ${facts}`}
                    {r.saidBy && <> · {t('specs.scope.card.saidBy')} <span dir="auto">{r.saidBy}</span></>}
                  </span>
                </li>
              )
            })}
          </ul>
          {column.items.length > shown && <SecondaryButton className="m-3 self-start" onClick={() => setShown(shown + SHOWN)} data-release-scope-more="">{t('specs.releases.compare.more', { count: column.items.length - shown })}</SecondaryButton>}
        </section>
      ))}
    </section>
  )
}

export function DecisionWords({ decision }: { decision: RequirementDecision | null }) {
  const { t } = useTranslation()
  return <>{decision === null ? t('specs.scope.frozen.nothing') : decisionText(decision, t, formatNumber)}</>
}

/** One requirement that two releases say something else about. */
export function ScopeChangeRow({ change: c }: { change: ReleaseScopeChange }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-1 px-4 py-3 text-label-sm" data-compare-scope-of={c.id}>
      <span className="min-w-0 wrap-anywhere">
        <span className="font-medium">{requirementName(c.id, t)}</span>
        {c.title && <>: <span dir="auto">{titleWords(c.title)}</span></>}
        {c.spec && <span className="text-foreground/70"> · <span dir="auto">{c.spec.title}</span></span>}
      </span>
      <span className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5">
        <span className="text-foreground/70">{t('specs.releases.compare.before')} <DecisionWords decision={c.from} /></span>
        <span>{t('specs.releases.compare.after')} <DecisionWords decision={c.to} /></span>
      </span>
    </li>
  )
}
