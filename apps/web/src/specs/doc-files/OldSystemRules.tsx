/**
 * QAL-2: beside the file of whole pages, the way to the other file that a project can give away: only the rules of its old system, each with how
 * sure it is (docs/specs/publish-old-system.md). Somebody who wants one of the two finds the other one first, and nothing else says that it is there.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSystemView, PlatformClient } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { SPECS_LINK_WRAP } from '../components/specs-styles'
import { oldSystemStepPath } from '../paths'
import type { FileTarget } from './model'

/** The file can have rules of an old system: it is of the pages of a project, or of one feature. */
export const canHoldRules = (target: FileTarget): boolean =>
  target.of === 'document' ? target.kind === 'feature' && !target.shared : target.of === 'page' && target.modules.some((m) => m === 'requirements' || m === 'complete')

/** The system whose rules can be published now; null without one, without a rule, and while that is switched off. */
export function systemToPublish(view: Pick<OldSystemView, 'system'>): { id: string; name: string } | null {
  const { system } = view
  const hasRules = system?.steps.some((s) => s.step === 'write' && (s.numbers?.rules ?? 0) > 0)
  const isOff = system?.steps.some((s) => s.step === 'publish' && s.reason === 'switched_off')
  return system && hasRules && !isOff ? { id: system.id, name: system.name } : null
}

export function OldSystemRulesLine({ name, href }: { name: string; href: string }) {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm wrap-anywhere text-foreground/70" data-document-file-rules="">
      {t('specs.docFiles.oldSystem.text', { name })}{' '}
      <ShellLink href={href} className={SPECS_LINK_WRAP}>{t('specs.docFiles.oldSystem.link')}</ShellLink>
    </p>
  )
}

export interface OldSystemRulesProps {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  client: Pick<PlatformClient, 'call'>
}

export function OldSystemRules({ orgId, orgSlug, projectId, projectKey, client }: OldSystemRulesProps) {
  const [system, setSystem] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => {
    let isHere = true
    // it is one more way: a project whose answer does not come has the file of its pages all the same
    client.call('specs.oldSystem.get', { params: { orgId, projectId }, query: {} }).then(
      (view) => isHere && setSystem(systemToPublish(view)),
      () => {},
    )
    return () => {
      isHere = false
    }
  }, [client, orgId, projectId])
  return system && <OldSystemRulesLine name={system.name} href={oldSystemStepPath(orgSlug, projectKey, system.id, 'publish')} />
}
