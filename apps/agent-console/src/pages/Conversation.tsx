/** `areas/<area>/conversations/<id>`: one conversation of the person with an agent. The list of them all stands at `/work`. `<id>/code`: the same agent for a program (TLK-3). */
import { OneTalk } from '../chat/pages/OneTalk.tsx'
import { READY_CODE } from '../ready-code/page.ts'
import { CODE, codeOfTalk, mayUseCode } from '../ready-code/place.ts'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { areaPath, workPath } from '../state/address.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'

const WAY = 'mb-2 inline-flex min-h-9 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11'

export function Conversation({ area, me, rest }: ConsolePageProps) {
  const { t } = useTexts()
  const [id, part, ...more] = rest
  if (id !== undefined && part === CODE && more.length === 0 && mayUseCode(area)) return <CodeOfTalk key={id} area={area} me={me} id={id} />
  if (id === undefined || part !== undefined) return <NoSuchPage />
  return (
    <OneTalk
      key={id}
      area={area}
      me={me}
      id={id}
      above={
        <p className="flex flex-wrap gap-x-4">
          <Link to={workPath(area.id, 'chat')} className={WAY}>
            {t('chat.all')}
          </Link>
          {mayUseCode(area) && <Link to={codeOfTalk(area.id, id)} className={WAY}>{t('chat.code')}</Link>}
        </p>
      }
    />
  )
}

/** Nothing of what was said comes into the example: only which agent it was. */
function CodeOfTalk({ area, me, id }: Pick<ConsolePageProps, 'area' | 'me'> & { id: string }) {
  const { t } = useTexts()
  const known = useAnswer('conversations.get', { params: { area: area.id, conversation: id } })
  if (!known.data) return <Page title={t('chat.code')} known={known} />
  const { package: name, agent } = known.data
  return <OpenPage page={READY_CODE} area={area} me={me} of={{ kind: 'agent' as const, package: name, name: agent }} here={codeOfTalk(area.id, id)} back={{ to: areaPath(area.id, 'conversations', id), words: t('chat.title') }} />
}
