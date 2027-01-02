/**
 * QAL-1: what an owner or admin of the organisation reads where the agent was refused because it has no AI connection it can use. The
 * sentence of everybody else tells them to ask an owner; that is they themselves, so they get what helps instead: the short form right
 * there (`connect-ai.tsx`), the connections that only have to be chosen, or the way to the AI settings when the one there is does not work.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { FirstChoices } from '../components/FoundMore'
import { OFFERED_CONNECTIONS, useConnectAi, type SetupClient } from './connect-ai'
import type { MissingAi } from './missing-ai'
import { readinessChanged } from './readiness'

const WORDS: Record<MissingAi, string> = { none: 'specs.agent.missing.none', failing: 'specs.agent.missing.failing', notShared: 'specs.agent.missing.notShared' }

export default function AgentMissesAi({ org, missing, onDone, client = platform }: { org: Pick<CurrentOrg, 'orgId' | 'slug'>; missing: MissingAi; onDone?(): void; client?: SetupClient }) {
  const { t } = useTranslation()
  const [isDone, setDone] = useState(false)
  const done = useRef<HTMLParagraphElement>(null)
  const { busy, problem, usable, onSetUp, onUse, dialog } = useConnectAi(client, org.orgId, {
    isMissing: missing === 'none' && !isDone,
    onChanged: async (isDefault) => {
      setDone(isDefault)
      if (isDefault) onDone?.()
      readinessChanged(client)
    },
  })
  // the button is gone with what it was for: the focus goes to the words that say so, and they are read
  useEffect(() => {
    if (isDone && !busy) done.current?.focus()
  }, [isDone, busy])
  if (isDone) return <p ref={done} tabIndex={-1} className="rounded-md border border-border px-3 py-2 text-label-sm outline-none" data-ai-missing="done">{t('specs.agent.missing.done')}</p>
  const offered = missing === 'none' ? usable : []
  return (
    <Notice tone="info">
      <span className="flex min-w-0 flex-col items-start gap-2 wrap-anywhere" data-ai-missing={missing}>
        <span>{t(offered.length > 0 ? 'specs.agent.missing.noDefault' : WORDS[missing])}</span>
        {problem && <span>{t(problem)}</span>}
        {missing === 'none' ? (
          <span className="flex min-w-0 flex-wrap gap-2">
            <FirstChoices items={offered} most={OFFERED_CONNECTIONS} disabled={busy}>{(one) => (
              <PrimaryButton key={one.slug} aria-disabled={busy} onClick={() => !busy && onUse(one.slug)} data-ai-use={one.slug}>{t('specs.agent.setup.use', { name: one.name })}</PrimaryButton>
            )}</FirstChoices>
            {offered.length > 0
              ? <SecondaryButton aria-disabled={busy} onClick={(event) => onSetUp(event.currentTarget)} data-ai-connect="">{t('specs.agent.setup.addAnother')}</SecondaryButton>
              : <PrimaryButton aria-disabled={busy} onClick={(event) => onSetUp(event.currentTarget)} data-ai-connect="">{t(busy ? 'specs.agent.setup.saving' : 'specs.agent.missing.connect')}</PrimaryButton>}
          </span>
        ) : (
          <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/ai`} className="underline underline-offset-2" data-ai-settings="">{t('specs.agent.setup.openSettings')}</ShellLink>
        )}
      </span>
      {dialog}
    </Notice>
  )
}
