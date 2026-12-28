/** The servers of the company that are asked before a text or an action goes on (SAF-7), and the formats that are always checked. */
import { useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'
import { AwayField, CheckServers, type ChecksOfArea, type OfServer, Places } from './CheckServers.tsx'
import { isCloud } from './own-checks.ts'

const WORDS = { none: 'content.checks.none', about: 'content.checks.about', more: 'content.checks.more', save: 'content.checks.save.title' } as const

export function OwnChecks(props: ChecksOfArea) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="own-checks" className="min-w-0 rounded-lg border bg-paper px-4 pt-3 pb-4">
      <h3 id="own-checks" className="mb-2 font-medium">
        {t('content.checks')}
      </h3>
      <CheckServers
        {...props}
        isHere={(server) => !isCloud(server)}
        words={WORDS}
        beside={(of) =>
          of.check && of.change && (
            <span className="w-44 max-w-full">
              <AwayField {...of} />
            </span>
          )
        }
        details={(of) => (of.check && of.change ? <Where key={of.server.id} {...of} /> : null)}
      />
      <p className="mt-3 border-t border-subtle pt-3">
        <span className="font-medium">{t('content.checks.formats')}</span> <span className="text-label text-secondary">{t('content.checks.formats.on')}</span>
        <span className="block text-label text-secondary">{t('content.checks.formats.about')}</span>
      </p>
    </section>
  )
}

function Where(of: OfServer) {
  const { t } = useTexts()
  return of.server.kind === 'opa' ? <p className="break-words">{t('content.checks.where.opa', { name: visible(of.server.name) })}</p> : <Places {...of} />
}
