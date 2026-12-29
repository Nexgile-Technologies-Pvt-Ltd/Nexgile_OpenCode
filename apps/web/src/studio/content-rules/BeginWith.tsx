/** Ready beginnings (SAF-2): rules for a bank, an insurance, a practice, a shop or a public office, with 20 examples each. They go on top of the draft. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { addRules, changesOfWritten, RULE_BEGINNINGS, type RuleBeginning, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import type { StudioContentRulesPage } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { useStep } from '../release/parts'
import { DifferenceTable } from './Draft'
import { Card, Refused } from './parts'
import { rulesOf } from './rules'
import { rulesProblem } from './words'

const CHIP = 'h-7 rounded-full !px-3 text-label-sm max-md:h-11'

export interface BeginWithProps {
  client: StudioClient
  orgId: string
  page: StudioContentRulesPage
  onDone(page: StudioContentRulesPage, words: string): void
  onRefused(): void
}

export function BeginWith(props: BeginWithProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<RuleBeginning | null>(null)
  const { draft, mayWrite, isPersonal } = props.page
  if (!mayWrite || isPersonal) return null
  const waits = draft !== null && draft.version.state !== 'draft'
  return (
    <Card title={t('studio.contentRules.beginning.title')} name="beginnings">
      {waits
        ? <p className="text-label-sm text-secondary" data-rules-begin-later="">{t('studio.contentRules.note.waits', { number: draft.version.number })}</p>
        : (
          <ul role="list" className="flex min-w-0 flex-wrap gap-2">
            {RULE_BEGINNINGS.map((one) => <li key={one.id}><SecondaryButton onClick={() => setOpen(one)} className={CHIP} data-rules-beginning={one.id}>{t(`studio.contentRules.beginning.of.${one.id}`)}</SecondaryButton></li>)}
          </ul>
        )}
      {open && <BeginDialog {...props} beginning={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function BeginDialog({ client, orgId, page, beginning, onDone, onRefused, onClose }: BeginWithProps & { beginning: RuleBeginning; onClose(): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(onRefused, rulesProblem)
  const { draft, newest } = page
  const number = draft?.version.number ?? (newest?.version.number ?? 0) + 1
  const name = t(`studio.contentRules.beginning.of.${beginning.id}`)
  // whoever writes the rules sees all of them, so nothing is missing here
  const { sets, ...now } = rulesOf(draft ?? newest) as WrittenRules
  const changes = changesOfWritten({ ...now, ...(sets && { sets }) }, { ...addRules(now, beginning.rules), ...(sets && { sets }) })
  const press = () => run('begin', async () => {
    const body = { draft: draft && { id: draft.version.id, revision: draft.version.revision }, newest: newest?.version.number ?? null }
    // pressed again after an answer that never came, it changes nothing the second time
    const next = await client.call('studio.contentRules.begin', { params: { orgId, beginning: beginning.id }, body })
    onClose()
    onDone(next, t('studio.contentRules.beginning.done', { name, number }))
  })
  return (
    <SettingsDialog
      name="rules-begin" title={t('studio.contentRules.beginning.dialog', { name })} wide="xl" busy={busy !== null} onClose={onClose}
      description={<p>{t(changes.length > 0 ? 'studio.contentRules.beginning.about' : 'studio.contentRules.beginning.allThere', { number, count: formatNumber(beginning.examples.length) })}</p>}
      actions={(
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton onClick={() => void press()} disabled={busy !== null} data-rules-begin-now="">{t(busy ? 'studio.contentRules.saving' : 'studio.contentRules.beginning.press', { number })}</PrimaryButton>
        </>
      )}
    >
      {changes.length > 0 && <DifferenceTable changes={changes} />}
      <Refused error={error} />
    </SettingsDialog>
  )
}
