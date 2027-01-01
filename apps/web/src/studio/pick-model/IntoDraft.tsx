/** What the press writes into the draft: a role and a role that steps in for it, never a fixed name. Beside it, other agents for which a cheaper model did as well. */
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import type { StudioModelChoice, StudioModelHint } from '@nexgile/platform-client'
import { formatPercent } from '../../format'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { Card } from '../judges/parts'
import { type Take, yamlOf } from './into'

/** A cheaper model did as well for an agent. Studio changes nothing by itself: the button leads to the page of that agent. */
export function Hint({ hint: { agent, model, savesPercent }, href, isHere = false }: { hint: StudioModelHint; href: string; /** On the form of this agent, so its name is known. */ isHere?: boolean }) {
  const { t } = useTranslation()
  const values = { title: agent.title, model, percent: formatPercent(savesPercent) }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-model-hint={agent.id}>
      <p dir="auto" className="flex min-w-0 flex-1 basis-56 items-start gap-2"><Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /><span className="min-w-0 wrap-anywhere">{t(isHere ? 'studio.pick.hint.here' : 'studio.pick.hint.other', values)}</span></p>
      <ShellLink href={href} aria-label={t('studio.pick.hint.lookNamed', values)} className={SECONDARY_BUTTON_CLASS} data-hint-look="">{t('studio.pick.hint.look')}</ShellLink>
    </div>
  )
}

export function IntoDraft({ choice, take, hints, hrefOf }: { choice: StudioModelChoice; take: Take; hints: readonly StudioModelHint[]; hrefOf(agent: string): string }) {
  const { t } = useTranslation()
  const { reserve } = choice
  return (
    <Card name="into" title={t('studio.pick.into.title')}>
      <pre dir="ltr" className="min-w-0 overflow-x-auto rounded-lg border border-border bg-sunken p-3 font-mono text-label-sm whitespace-pre-wrap [font-variant-ligatures:none] wrap-anywhere" data-into-draft="">{yamlOf(choice.agent.id, take)}</pre>
      <p className="text-label-sm text-secondary">{t('studio.pick.into.role')}</p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-reserve={take.reserve ?? 'none'}>
        {take.isKept ? t('studio.pick.into.kept', { reserve: take.reserve })
          : reserve ? t(reserve.isApart ? 'studio.pick.into.apart' : 'studio.pick.into.reserve', { reserve: reserve.role, model: reserve.model }) : t('studio.pick.into.noReserve')}
      </p>
      {hints.slice(0, 5).map((hint) => <Hint key={hint.agent.id} hint={hint} href={hrefOf(hint.agent.id)} />)}
    </Card>
  )
}
