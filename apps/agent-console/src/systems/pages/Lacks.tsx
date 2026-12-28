/** Rights that an account does not have over there, and the words with which somebody asks for them. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import type { OfSystemProps } from './SystemPage.tsx'

export function Lacks({ app, connection, lacks }: { app: Pick<AppDescription, 'name'>; connection: string; lacks: NonNullable<NonNullable<OfSystemProps['chosen']>['ready']['lacks']> }) {
  const { t, language } = useTexts()
  return (
    <section aria-label={t('connections.lacks')} className="space-y-3 rounded-lg border border-destructive/40 bg-destructive-tint px-4 py-4 text-label">
      <h2 className="text-label-lg font-semibold">{t('connections.lacks')}</h2>
      <p className="break-words">{t('connections.lacks.more', { connection, system: app.name, rights: lacks.rights.map(({ title }) => `“${title[language]}”`).join(', ') })}</p>
      <CopyText text={lacks.page} name={t('connections.lacks')} label={t('connections.lacks.copy')} copied="connections.lacks.copied" notCopied="connections.lacks.copied.not" />
    </section>
  )
}
