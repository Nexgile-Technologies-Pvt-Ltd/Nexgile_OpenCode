/** Whoever makes a connection because another page wants it goes on there, once it is made. */
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { cameFrom, goOnPath } from '../address.ts'

/** `waits`: nobody has connected its account yet, and without one nothing works. */
export function GoOn({ area, connection, waits }: { area: string; connection: string; waits: boolean }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const from = cameFrom(area, address.query())
  return (
    from && (
      <Notice kind={waits ? 'info' : 'good'} data-go-on="">
        {waits && `${t('connections.goOn.account')} `}
        <Link to={goOnPath(from, connection)} className="font-medium underline underline-offset-2">
          {t(`connections.goOn.${from.what === 'releases' ? 'release' : 'base'}${waits ? '.later' : ''}`)}
        </Link>
      </Notice>
    )
  )
}
