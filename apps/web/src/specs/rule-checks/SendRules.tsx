/** RUL-3.2: **Send for checking** in the Rules tab of a feature: its rules, all of a kind or single ones, to people who know them. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureRuleView } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import type { SpecDocumentContext } from '../editor/registries'
import { projectKeyOfPage } from '../features/ChangesPanel'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ruleCheckProgressPath } from '../paths'
import type { Checkable } from './model'
import { SendChecksDialog, type SendableRule } from './SendChecksDialog'
import { useAreas } from './useAreas'

/** The rules of the text that nobody has confirmed. */
export const sendableRules = (rules: readonly FeatureRuleView[]): SendableRule[] =>
  rules.flatMap((r) => (r.inText && r.certainty && r.certainty.state !== 'confirmed' ? [{ id: r.id, ref: r.ref, text: r.text, state: r.certainty.state satisfies Checkable }] : []))

export function SendRules({ ctx, client, rules }: { ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId' | 'projectId' | 'allowed' | 'shared'>; client: Pick<SpecsClient, 'call'>; rules: readonly FeatureRuleView[] }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const on = useFlag('specs.rule_checks', ctx.orgId)
  /** The rules as they were when the dialog opened: they do not change under the person's choices. */
  const [open, setOpen] = useState<readonly SendableRule[] | null>(null)
  const areas = useAreas(client, ctx.orgId, ctx.projectId, open !== null)
  const sendable = sendableRules(rules)
  if (!on || ctx.shared || !ctx.allowed.includes('document.edit') || !rules.some((r) => r.certainty)) return null
  const key = projectKeyOfPage()
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-send-rules={sendable.length}>
      <SecondaryButton className="h-8 px-3 text-label-sm" disabled={sendable.length === 0} aria-disabled={sendable.length === 0} onClick={() => setOpen(sendable)} data-send-rules-open="">{t('specs.ruleChecks.send.openHere')}</SecondaryButton>
      {sendable.length === 0 && <span className="text-foreground/70" data-send-rules-none="">{t('specs.ruleChecks.send.allConfirmed')}</span>}
      {org && key && <ShellLink href={ruleCheckProgressPath(org.slug, key)} className="text-foreground/70 underline underline-offset-2 hover:text-accent" data-send-rules-progress="">{t('specs.ruleChecks.overview.title')}</ShellLink>}
      {open && (
        <SendChecksDialog
          areas={areas.state}
          only={{ documentId: ctx.documentId, rules: open }}
          onRetry={areas.reload}
          onSend={(body) => client.call('specs.ruleChecks.send', { params: { orgId: ctx.orgId, projectId: ctx.projectId }, body })}
          onClose={() => setOpen(null)}
          onSent={() => {}}
        />
      )}
    </div>
  )
}
