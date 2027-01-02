/**
 * The note under the features of a spec (`SpecFeaturesDialog`): with a feature that is taken off, the links between the
 * spec's criteria and that feature's rules go (**Rule changes**), and they do not come back with it.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecRuleChange } from '@nexgile/platform-client'
import { WarningNotRead } from '../components/choices'
import type { SpecsClient } from '../hooks/useSpecsProject'

export type RuleLink = Pick<SpecRuleChange, 'landedAt'> & { feature: Pick<SpecRuleChange['feature'], 'id' | 'title'> }

/** How many links go with each feature that is no longer chosen; what landed in the feature's text stays. */
export function lostRuleLinks(links: readonly RuleLink[], selected: readonly string[]): { id: string; title: string; count: number }[] {
  const lost = new Map<string, { id: string; title: string; count: number }>()
  for (const { feature, landedAt } of links) {
    if (landedAt !== null || selected.includes(feature.id)) continue
    const entry = lost.get(feature.id) ?? { ...feature, count: 0 }
    entry.count++
    lost.set(feature.id, entry)
  }
  return [...lost.values()]
}

export function LostRuleLinks({ links, selected }: { links: readonly RuleLink[]; selected: readonly string[] }) {
  const { t } = useTranslation()
  const lost = lostRuleLinks(links, selected)
  return (
    <div role="status" className="empty:hidden">
      {lost.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-lost-rule-links="">
          {lost.map(({ id, title, count }) => <li key={id} className="min-w-0 wrap-anywhere">{t('specs.features.spec.lostLinks', { count, title })}</li>)}
        </ul>
      )}
    </div>
  )
}

/** The links of the spec, read once while the dialog is open. */
export function LostRuleLinksNote({ client, orgId, specId, selected, takesOff }: { client: Pick<SpecsClient, 'call'>; orgId: string; specId: string; selected: readonly string[]; /** A feature of the spec is no longer chosen. */ takesOff: boolean }) {
  const [links, setLinks] = useState<readonly RuleLink[]>([])
  const [failed, setFailed] = useState<{ error: unknown } | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    client.call('specs.ruleChanges.list', { params: { orgId, specId } }).then(
      (answer) => {
        if (!live) return
        setLinks(answer.items)
        setFailed(null)
      },
      // a spec without a document of criteria has no links: that one is not said (`WarningNotRead`)
      (error: unknown) => live && setFailed({ error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, round, specId])
  if (failed) return takesOff ? <WarningNotRead of="ruleLinks" error={failed.error} again={() => setRound((now) => now + 1)} /> : null
  return <LostRuleLinks links={links} selected={selected} />
}
