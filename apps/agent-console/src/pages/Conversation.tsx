/** `areas/<area>/conversations/<id>`: one conversation of the person with an agent. The list of them all stands at `/work`. */
import { OneTalk } from '../chat/pages/OneTalk.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { workPath } from '../state/address.ts'
import { useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import type { ConsolePageProps } from './index.ts'

export function Conversation({ area, me, rest }: ConsolePageProps) {
  const { t } = useTexts()
  const [id, ...more] = rest
  if (id === undefined || more.length > 0) return <NoSuchPage />
  return (
    <OneTalk
      key={id}
      area={area}
      me={me}
      id={id}
      above={
        <Link to={workPath(area.id, 'chat')} className="mb-2 inline-flex min-h-9 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
          {t('chat.all')}
        </Link>
      }
    />
  )
}
