/** What two open specs share (IMP-6): the rules with both wordings, the features and the files; the first of many, and how many more there are. */
import { useTranslation } from 'react-i18next'
import type { SpecOverlap } from '@nexgile/platform-client'
import { actionKey, ruleLabel } from '../feature-rules/model'
import { VERDICT_KEYS } from './model'

function SharedRule({ rule }: { rule: SpecOverlap['rules'][number] }) {
  const { t } = useTranslation()
  const side = (key: string, changes: SpecOverlap['rules'][number]['mine']) => (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-foreground/70">{t(key)}</dt>
      {changes.map((c, i) => <dd key={`${i}:${c.criterionId}`} className="wrap-anywhere">{t('specs.overlaps.change', { criterion: c.criterionId, action: t(actionKey(c.action)), wording: c.wording })}</dd>)}
    </div>
  )
  return (
    <li className="flex min-w-0 flex-col gap-1" data-overlap-rule={rule.verdict}>
      <p className="wrap-anywhere"><span className="font-medium">{t(VERDICT_KEYS[rule.verdict])}:</span> {t('specs.overlaps.rule', { rule: ruleLabel(rule, 300), feature: rule.feature.title })}</p>
      <dl className="grid min-w-0 gap-2 ps-3 sm:grid-cols-2">
        {side('specs.overlaps.mine', rule.mine)}
        {side('specs.overlaps.theirs', rule.theirs)}
      </dl>
    </li>
  )
}

export function SharedParts({ overlap }: { overlap: SpecOverlap }) {
  const { t } = useTranslation()
  const { rules, features, files, counts } = overlap
  const more = (shown: number, total: number) => (total > shown ? ` ${t('specs.overlaps.more', { count: total - shown })}` : '')
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-2 text-label-sm" data-overlap-shared="">
      {rules.length > 0 && <ul className="flex min-w-0 flex-col gap-2">{rules.map(rule => <SharedRule key={rule.id} rule={rule} />)}</ul>}
      {counts.rules > rules.length && <p>{more(rules.length, counts.rules)}</p>}
      {features.length > 0 && <p className="wrap-anywhere" data-overlap-features={counts.features}>{t('specs.overlaps.features', { count: counts.features, names: features.map(f => f.title).join(', ') })}{more(features.length, counts.features)}</p>}
      {files.length > 0 && (
        <div data-overlap-files={counts.files}>
          <p>{t('specs.overlaps.files', { count: counts.files })}</p>
          <ul className="ms-4 list-disc font-mono">{files.map(file => <li key={file} className="wrap-anywhere">{file}</li>)}</ul>
          {counts.files > files.length && <p>{more(files.length, counts.files)}</p>}
        </div>
      )}
    </div>
  )
}
