/**
 * What the company map says of a term of Specs (USE-5, docs/specs/terms.md#beside-the-company-map): the same, something else, or nothing yet, with **Take the map's** and **Propose for the map**. Both ask
 * before they do it, because nothing on this page takes them back.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecTerm, SpecTermOnMapBody } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { OnMap } from '../../shell/on-company-map'
import { ShellLink } from '../../shell/ShellLink'
import { mapEntryPath } from '../paths'
import type { TermProblem } from './terms-model'

/** What one person may do about it. */
export interface BesideMap {
  /** They may look at an entry on the page of the map. */
  opens: boolean
  take: boolean
  propose: boolean
}
export interface OnMapAsked { do: SpecTermOnMapBody['do']; term: SpecTerm }

const TONES = { good: 'bg-success-tint text-success', bad: 'bg-destructive-tint text-destructive', quiet: 'bg-foreground/10 text-foreground', waits: 'bg-info-tint text-info' } as const
const CHIP = 'inline-block w-fit max-w-full rounded-full px-2.5 py-0.5 text-label-sm font-medium wrap-anywhere'

export function TermBesideMap({ term, may, orgSlug, busy, onAsk }: { term: SpecTerm; may: BesideMap; orgSlug: string; busy: boolean; onAsk(asked: OnMapAsked): void }) {
  const { t } = useTranslation()
  const { map } = term
  const chip = (tone: keyof typeof TONES, words: string) => {
    const look = `${CHIP} ${TONES[tone]}`
    return map && may.opens
      ? <ShellLink href={mapEntryPath(orgSlug, map.entry)} className={`${look} underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`} dir="auto" data-term-entry={map.entry}>{words}</ShellLink>
      : <span className={look} dir="auto">{words}</span>
  }
  const says = map?.text ? <q className="text-label-sm text-foreground/70 wrap-anywhere" dir="auto">{map.text}</q> : null
  const take = map && may.take && (
    <SecondaryButton onClick={() => onAsk({ do: 'take', term })} disabled={busy} aria-label={t('specs.terms.map.takeNamed', { term: term.term })} data-term-take={term.term}>{t('specs.terms.map.take')}</SecondaryButton>
  )
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5" data-term-on-map={map?.state ?? 'none'}>
      <span className="text-label-sm text-muted-foreground @2xl:sr-only">{t('specs.terms.map.column')}</span>
      {!map && (
        <>
          <span className="text-label-sm text-foreground/70">{t('specs.terms.map.notYet')}</span>
          {may.propose && term.state === 'agreed' && term.meaning.trim() !== '' && (
            <SecondaryButton onClick={() => onAsk({ do: 'propose', term })} disabled={busy} aria-label={t('specs.terms.map.proposeNamed', { term: term.term })} data-term-propose={term.term}>{t('specs.terms.map.propose')}</SecondaryButton>
          )}
        </>
      )}
      {map && (map.state === 'same' || map.state === 'taken_over') && (
        <>
          {chip('good', t('specs.terms.map.same', { title: map.title ?? term.term }))}
          {map.state === 'taken_over' && <span className="text-label-sm text-foreground/70">{t('specs.terms.map.changedThere')}</span>}
        </>
      )}
      {map?.state === 'differs' && <>{chip('bad', map.by ? t('specs.terms.map.says', { words: map.by }) : t('specs.terms.map.saysElse'))}{says}{take}</>}
      {map?.state === 'known' && <>{chip('quiet', t('specs.terms.map.knows', { title: map.title ?? term.term }))}{says}{take}</>}
      {map?.state === 'proposed' && chip('waits', t('specs.terms.map.proposed'))}
      {map && (map.state === 'own' || map.state === 'outdated') && <OnMap map={map} orgSlug={orgSlug} />}
    </div>
  )
}

export function OnMapDialog({ asked: { do: what, term }, onDo, onRefused, onClose }: { asked: OnMapAsked; onDo(): Promise<void>; onRefused(error: unknown): TermProblem; onClose(): void }) {
  const { t } = useTranslation()
  const line = (label: string, text: string): ReactNode => (
    <p className="min-w-0 text-label-sm wrap-anywhere"><span className="text-muted-foreground">{label}</span> <span dir="auto">{text}</span></p>
  )
  return (
    <ConfirmDialog
      name={`term-${what}`}
      title={t(what === 'take' ? 'specs.terms.map.takeTitle' : 'specs.terms.map.proposeTitle', { term: term.term })}
      description={t(what === 'take' ? 'specs.terms.map.takeBody' : 'specs.terms.map.proposeBody')}
      confirmLabel={t(what === 'take' ? 'specs.terms.map.take' : 'specs.terms.map.propose')}
      busyLabel={t(what === 'take' ? 'specs.terms.map.taking' : 'specs.terms.map.proposing')}
      describe={onRefused}
      onClose={onClose}
      onConfirm={onDo}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        {line(t('specs.terms.map.yours'), term.meaning)}
        {what === 'take' && term.map?.text && line(t('specs.terms.map.theirs'), term.map.text)}
      </div>
    </ConfirmDialog>
  )
}
