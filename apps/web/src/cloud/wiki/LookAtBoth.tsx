/** A part that somebody wrote by hand beside what the agent would write, now that the code beside it is another one. */
import { useTranslation } from 'react-i18next'
import type { WikiSection } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useStep } from '../use-step'
import { LineLink } from './LineLinks'
import { Refused } from './parts'
import { shortCommit, wholeLinesWord } from './shape'
import { WikiBlocks } from './WikiText'
import { personName } from './words'

const SIDE = 'flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-3 text-label'

export function LookAtBoth({ section, mayEdit, onClose, onDecide }: { section: WikiSection; mayEdit: boolean; onClose(): void; onDecide(decision: 'right' | 'take'): Promise<void> }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const { toLookAt, byHand } = section
  if (!toLookAt) return null
  const changed = section.lines.filter((lines) => lines.isChanged)
  const name = personName(t, byHand?.by.name ?? null)
  return (
    <SettingsDialog
      name="wiki-both" wide="xl" scrollBody busy={busy} onClose={onClose} title={section.heading ? written(section.heading) : t('web.wiki.both.title')}
      description={<p>{t('web.wiki.both.about', { name, commit: shortCommit(toLookAt.commit), when: formatDateTime(toLookAt.at) })}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t(mayEdit ? 'cloud.common.cancel' : 'common.close')}</SecondaryButton>
          {mayEdit && toLookAt.blocks && <SecondaryButton disabled={busy} onClick={() => run(() => onDecide('take'))} data-take="">{t('web.wiki.both.take')}</SecondaryButton>}
          {mayEdit && <PrimaryButton disabled={busy} onClick={() => run(() => onDecide('right'))} data-right="">{t('web.wiki.look.right')}</PrimaryButton>}
        </>
      }
    >
      {changed.length > 0 && <p className="text-label-sm">{t('web.wiki.both.changed')} {changed.map((lines, n) => <span key={wholeLinesWord(lines)}>{n > 0 && ', '}<LineLink lines={lines} isWhole /></span>)}</p>}
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <section aria-label={t('web.wiki.both.theirs', { name })} className={SIDE} data-both="person">
          <h3 className="text-label-sm font-medium text-secondary">{t('web.wiki.both.theirs', { name })}</h3>
          <WikiBlocks blocks={section.blocks} lines={section.lines} />
        </section>
        <section aria-label={t('web.wiki.both.agents')} className={SIDE} data-both="agent">
          <h3 className="text-label-sm font-medium text-secondary">{t('web.wiki.both.agents')}</h3>
          {toLookAt.blocks ? <WikiBlocks blocks={toLookAt.blocks} lines={toLookAt.lines} /> : <p className="text-secondary">{t('web.wiki.both.none')}</p>}
        </section>
      </div>
      <Refused error={error} />
    </SettingsDialog>
  )
}
