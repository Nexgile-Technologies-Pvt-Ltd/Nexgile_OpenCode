/** `areas/<area>/conversations/<id>`: one conversation of the person with an agent. */
import { TalkView, useTalk } from '../chat/pages/TalkView.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { visible } from '../ui/outside.ts'
import type { ConsolePageProps } from './index.ts'

export function Conversation({ area, me, rest }: ConsolePageProps) {
  const [id, ...more] = rest
  return id === undefined || more.length > 0 ? <NoSuchPage /> : <One key={id} area={area} me={me} id={id} />
}

function One({ area, me, id }: Pick<ConsolePageProps, 'area' | 'me'> & { id: string }) {
  const { t } = useTexts()
  const about = useAnswer('conversations.get', { params: { area: area.id, conversation: id } })
  const { talk, state } = useTalk(area.id, id)
  const known = { data: about.data && state.at !== null ? about.data : undefined, at: about.at, error: about.error ?? state.error, refresh: async () => void (await Promise.all([about.refresh(), talk.refresh()])) }
  return (
    <Page title={about.data?.title ? visible(about.data.title) : t('chat.title')} known={known}>
      {about.data && <TalkView place={{ area, me, hasInbox: true }} about={about.data} onChange={about.refresh} talk={talk} state={state} />}
    </Page>
  )
}
