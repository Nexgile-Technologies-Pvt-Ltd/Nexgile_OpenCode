/** **Talk**, the way to a talk with the agent from a page of Cowork (EVR-4). Whoever shows it knows that the person may talk (`host.ts`). */
import { useTranslation } from 'react-i18next'
import { AudioLines } from 'lucide-react'
import { ShellLink } from '../shell/ShellLink'
import { askToTalk, talkPath } from './way-in'

export function TalkLink({ slug, className }: { slug: string; className: string }) {
  const { t } = useTranslation()
  return <ShellLink href={talkPath(slug)} onClick={(event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) askToTalk() }} className={className} data-talk-link=""><AudioLines aria-hidden="true" className="size-4 shrink-0" />{t('talk.button')}</ShellLink>
}
