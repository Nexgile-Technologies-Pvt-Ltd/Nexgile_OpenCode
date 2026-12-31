/** Whoever makes a connection because another page wants it goes on there, once it is made. */
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { cameFrom } from '../address.ts'

export function GoOn({ area }: { area: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const from = cameFrom(area, address.query())
  return (
    from && (
      <Notice kind="good" data-go-on="">
        <Link to={from.path} className="font-medium underline underline-offset-2">
          {t(from.what === 'releases' ? 'connections.goOn.release' : 'connections.goOn.base')}
        </Link>
      </Notice>
    )
  )
}
