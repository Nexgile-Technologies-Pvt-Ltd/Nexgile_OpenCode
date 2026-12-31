/** The keys of the page of a pull request (PRQ-5), for whoever looks for them. */
import { useTranslation } from 'react-i18next'
import { LINK } from '../../looks'

export function Keys({ mayComment, mayAsk }: { mayComment: boolean; mayAsk: boolean }) {
  const { t } = useTranslation()
  const keys: Array<readonly [string, string] | false> = [
    ['J', 'web.pullRequests.keys.next'], ['K', 'web.pullRequests.keys.before'], ['N', 'web.pullRequests.keys.change'], ['P', 'web.pullRequests.keys.changeBefore'], ['↑ ↓', 'web.pullRequests.keys.lines'],
    mayComment && ['C', 'web.pullRequests.keys.comment'], mayAsk && ['A', 'web.pullRequests.keys.ask'], ['R', 'web.pullRequests.keys.read'], ['F', 'web.pullRequests.keys.finish'],
  ]
  return (
    <details className="text-label-sm max-sm:hidden" data-keys="">
      <summary className={`${LINK} inline-flex min-h-6 cursor-pointer items-center`}>{t('web.pullRequests.keys.title')}</summary>
      <p className="pt-1 text-secondary">{t('web.pullRequests.keys.about')}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 pt-1">
        {keys.map((one) => one && <div key={one[0]} className="contents"><dt><kbd className="font-mono text-mono-ui">{one[0]}</kbd></dt><dd className="text-secondary">{t(one[1])}</dd></div>)}
      </dl>
    </details>
  )
}
