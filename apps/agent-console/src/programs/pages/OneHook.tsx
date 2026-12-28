/** One address, or one host at which a start may name an address: for what it is called, how it goes, and what can be done with it. */
import { useState, type ReactNode } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { type Hook, searchFor, shortOf } from '../hooks.ts'
import { Change, type Made, NewSecret, Remove, SendTest, Switch, type TestAnswer } from './Dialogs.tsx'
import { Last, SecretOnce, TestSaid } from './Hooks.tsx'

export function OneHook({ area: { id: area, roles }, id }: { area: AreaOfMe; id: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const known = useAnswer('webhooks.list', { params: { area } })
  const { data: hooks } = known
  const hook = hooks?.webhooks.find((one) => one.id === id)
  const [made, setMade] = useState<Made | null>(null)
  const [tested, setTested] = useState<TestAnswer | null>(null)
  const mayChange = maySee({ needs: 'webhooks.change' }, roles)
  const mayTest = maySee({ needs: 'webhooks.test' }, roles)
  const title = hook ? visible(shortOf(hook.address)) : t('programs.title')
  const toList = (): void => address.go(areaPath(area, 'programs'))
  return (
    <Page title={title} known={known}>
      <p className="mb-4">
        <Link to={areaPath(area, 'programs')} className="text-label text-link underline underline-offset-2 hover:no-underline">
          {t('programs.back')}
        </Link>
      </p>
      {hooks && !hook && <Notice>{t('programs.gone')}</Notice>}
      {hooks && hook && (
        <div className="max-w-3xl">
          <SecretOnce made={made} close={() => setMade(null)} />
          <Details hook={hook} />
          <TestSaid answer={tested} />
          <div className="mt-4 flex flex-wrap gap-3">
            {mayTest && <SendTest area={area} hooks={hooks} known={known} hook={hook} answered={setTested} />}
            <LinkButton to={areaPath(area, 'programs', 'calls') + searchFor({ webhook: hook.id })}>{t('programs.calls.there')}</LinkButton>
            {mayChange && (
              <>
                {hook.kind === 'address' && <Change area={area} hooks={hooks} known={known} hook={hook} />}
                <NewSecret area={area} hooks={hooks} known={known} hook={hook} made={setMade} />
                <Switch area={area} hooks={hooks} known={known} hook={hook} />
                <Remove area={area} hooks={hooks} known={known} hook={hook} gone={toList} />
              </>
            )}
          </div>
        </div>
      )}
    </Page>
  )
}

function Details({ hook }: { hook: Hook }) {
  const { t, language } = useTexts()
  const moment = (at: string): string => momentIn(language, Date.parse(at))
  const { secret, off } = hook
  const isHost = hook.kind === 'host'
  const rows: Array<[string, ReactNode] | null> = [
    [t('programs.last'), <Last key="last" hook={hook} />],
    off && [t('programs.off.since'), moment(off.since)],
    hook.waiting > 0 ? [t('programs.waiting'), new Intl.NumberFormat(language).format(hook.waiting)] : null,
    [t('programs.when'), isHost ? t('programs.events.start') : hook.events.join(', ')],
    isHost ? null : [t('programs.which'), hook.workflows === null ? t('programs.which.all') : hook.workflows.map(visible).join(', ')],
    isHost ? null : [t('programs.output'), t(hook.withOutput ? 'programs.output.with' : 'programs.output.without')],
    [t('programs.secret'), `${secret.source === 'stored' ? t('programs.secret.here') : t('programs.secret.there', { service: t(`programs.service.${secret.source}`), reference: visible(secret.reference ?? '') })} ${t(secret.oldUntil ? 'programs.secret.both' : 'programs.secret.since', { at: moment(secret.since), until: secret.oldUntil ? moment(secret.oldUntil) : '' })}`],
    [t('programs.by'), `${visible(hook.addedBy)}, ${moment(hook.addedAt)}`],
  ]
  return (
    <dl className="divide-y divide-subtle rounded-lg border bg-paper px-4 text-label">
      {rows.map(
        (row) =>
          row && (
            <div key={row[0]} className="gap-4 py-3 sm:grid sm:grid-cols-[14rem_minmax(0,1fr)]">
              <dt className="text-secondary">{row[0]}</dt>
              <dd className="min-w-0 break-words">{row[1]}</dd>
            </div>
          ),
      )}
    </dl>
  )
}
