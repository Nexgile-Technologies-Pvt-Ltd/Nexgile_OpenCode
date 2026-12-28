/**
 * Beside "Take in a service": what the assistant proposed for a sentence of the person (CNX-12), and the way to the systems that need no file.
 * It is an extra of the page. When it cannot be read, the page works without it.
 */
import { useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioMapKey } from '@nexgile/platform-client'
import { ShellLink } from '../../../shell/ShellLink'
import { useRead } from '../../changes/use-read'
import { nameOfThing } from '../../edit/things'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { readyName, whatOf } from '../../ready/standing'
import { Proposals, SMALL_BUTTON, type Proposed } from '../../ready/Proposals'
import { LINK } from '../parts'

export interface ReadySystemsProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  files: PackageFiles
  /** Where something of a ready connection is taken in: `todoist/action/make-task`, or `all` to look for it there. */
  readyHref(name: string): string
  /** A thing of the project on the canvas, such as `actions/make-task`. */
  thingHref(name: string): string
  hrefOf(key: StudioMapKey): string
  /** The field for a service of the person's own is on this page. */
  onOwn(): void
}

export function ReadySystems({ client, params: { orgId, projectId }, files, readyHref, thingHref, hrefOf, onOwn }: ReadySystemsProps) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('studio.assistant.get', { params: { orgId, projectId } }), [client, orgId, projectId])
  const { value, reading } = useRead(read)
  const all = <p><ShellLink href={readyHref('all')} className={`${LINK} text-label-sm`} data-proposal-all="">{t('studio.proposals.all')}</ShellLink></p>
  if (value === null && reading) return null
  if (!value?.proposed) {
    return (
      <section aria-label={t('studio.proposals.ready.title')} className={CARD} data-proposals="0">
        <h2 className={SECTION_TITLE}>{t('studio.proposals.ready.title')}</h2>
        <p className="text-label-sm">{t('studio.proposals.ready.about')}</p>
        {all}
      </section>
    )
  }
  const link = (href: string, look: string, words: 'use' | 'look', title: string): ReactNode => (
    <ShellLink href={href} aria-label={t(words === 'use' ? 'studio.proposals.useNamed' : 'studio.proposals.lookNamed', { title })} className={look} data-proposal-use={words}>{t(words === 'use' ? 'studio.proposals.use' : 'studio.proposals.look')}</ShellLink>
  )
  const use = ({ fit, standing, title, look }: Proposed): ReactNode => {
    if (standing.is === 'there') return link(thingHref(nameOfThing(standing.thing)), SMALL_BUTTON, 'look', title)
    if (fit.kind === 'ready') return link(readyHref(readyName(whatOf(fit))), look, 'use', title)
    const [kind, id] = fit.entry.split('/') as [StudioMapKey['kind'], string]
    return link(hrefOf({ kind, id }), look, 'look', title)
  }
  return (
    <Proposals
      needs={value.proposed.needs} files={files} use={use} more={all}
      own={<button type="button" onClick={onOwn} aria-label={t('studio.proposals.useNamed', { title: t('studio.proposals.own.title') })} className={SMALL_BUTTON} data-proposal-own="">{t('studio.proposals.use')}</button>}
    />
  )
}
