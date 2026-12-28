/** The lines that whoever looks after the Runtime writes into its settings file for another connection to this system, and what comes before and after them. */
import { rightsNeeded } from '@nexgile/agent-connectors/rights'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { type PageThere, pageThere, setUpPage, settingsText, type SignInWay, waysOf } from '@nexgile/agent-connectors/settings'
import { useId, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Notice } from '../../ui/Notice.tsx'

/** `taken`: the names that the area has already. */
export function SetUp({ app, taken }: { app: AppDescription; taken: readonly string[] }) {
  const { t } = useTexts()
  const id = useId()
  const ways = waysOf(app)
  const [way, setWay] = useState<SignInWay>(ways[0]!)
  const name = nameFor(app.id, taken)
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} className="text-title">
        {t('connections.setUp')}
      </h2>
      <fieldset>
        <legend className="mb-1 text-label font-medium">{t('connections.setUp.how')}</legend>
        {ways.map((one) => (
          <label key={one} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={id} className="mt-0.5 size-4 shrink-0" checked={way === one} onChange={() => setWay(one)} />
            <span className="min-w-0 break-words">{t(`connections.setUp.${one}`, { system: app.name })}</span>
          </label>
        ))}
      </fieldset>
      <ol className="list-decimal space-y-4 ps-5 text-label">
        {way === 'service_account' ? <ServiceAccount app={app} /> : way === 'certificate' ? <Certificate app={app} /> : <InSystem app={app} way={way} />}
        <li className="space-y-2">
          <p>{t('connections.setUp.lines')}</p>
          <CopyText text={settingsText(app, { name, way })} name={t('connections.setUp')} label={t('connections.setUp.copy')} copied="connections.setUp.copied" notCopied="connections.setUp.copied.not" />
        </li>
        <li>{t(`connections.setUp.then.${way}`)}</li>
      </ol>
    </section>
  )
}

/** What somebody does in the system before, with the page over there. */
function InSystem({ app, way }: { app: AppDescription; way: Exclude<SignInWay, 'service_account' | 'certificate'> }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const key = way === 'key' ? app.sign_in.key! : null
  return (
    <li className="space-y-2">
      <p className="break-words">
        {t(key ? 'connections.setUp.makeKey' : way === 'program' ? 'connections.setUp.program.register' : 'connections.setUp.back', { system: app.name, ...(key && { key: key.title[language] }) })} <PageOf app={app} page={setUpPage(app, way)} />
      </p>
      {(way === 'area' || way === 'person') && <code className="block rounded-md border px-3 py-2 font-mono text-mono-ui break-all select-all">{`${location.origin}${address.base}connect/callback`}</code>}
    </li>
  )
}

/** Each system that takes a certificate takes an RSA key of this size. */
const MAKES_BOTH = 'openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 -subj "/CN=agents" -keyout key.pem -out certificate.pem'

/** The key stays with whoever looks after the Runtime, and the system gets only its certificate. */
function Certificate({ app }: { app: AppDescription }) {
  const { t, language } = useTexts()
  const { account, certificate_as: names } = app.sign_in.certificate!
  return (
    <>
      <li className="space-y-2">
        <p className="break-words">{t('connections.setUp.certificate.make', { system: app.name })}</p>
        <CopyText text={MAKES_BOTH} name={t('connections.setUp.certificate.make', { system: app.name })} label={t('connections.setUp.certificate.copy')} copied="connections.setUp.certificate.copied" notCopied="connections.setUp.copied.not" />
        {names && <p className="break-words">{t('connections.setUp.certificate.both')}</p>}
      </li>
      <li className="break-words">
        {t('connections.setUp.certificate.register', { system: app.name })} <PageOf app={app} page={setUpPage(app, 'certificate')} />
      </li>
      {account && <li className="break-words">{t('connections.setUp.certificate.account', { account: account.title[language] })}</li>}
    </>
  )
}

/** Its key can reach everybody over there, so the page says it before somebody makes one. */
function ServiceAccount({ app }: { app: AppDescription }) {
  const { t, language } = useTexts()
  const { title, from } = app.sign_in.service_account!
  return (
    <>
      <li className="break-words">
        {t('connections.setUp.service_account.make', { system: app.name, key: title[language] })} <PageOf app={app} page={pageThere(app, from)} />
      </li>
      <li className="space-y-2">
        <p className="break-words">
          {t('connections.setUp.service_account.allow', { system: app.name })} <PageOf app={app} page={setUpPage(app, 'service_account')} />
        </p>
        <CopyText text={rightsNeeded(app).join(',\n')} name={t('connections.setUp.service_account.allow', { system: app.name })} label={t('connections.setUp.service_account.copy')} copied="connections.setUp.service_account.copied" notCopied="connections.setUp.copied.not" />
        <Notice title={t('connections.setUp.service_account.far.title')}>{t('connections.setUp.service_account.far', { system: app.name })}</Notice>
      </li>
    </>
  )
}

/** At some systems the page is one of the company's own, so its address can only be shown with an example. */
function PageOf({ app, page: { address, isExample } }: { app: AppDescription; page: PageThere }) {
  const { t } = useTexts()
  if (isExample) return <>{t('connections.setUp.ownPage', { system: app.name, address })}</>
  return (
    <a href={address} target="_blank" rel="noreferrer" className="underline underline-offset-2">
      {t('connections.setUp.page', { system: app.name })}
    </a>
  )
}

/** The name of the system, or with a number behind it when the area has that already. */
export function nameFor(app: string, taken: readonly string[]): string {
  if (!taken.includes(app)) return app
  for (let number = 2; ; number++) if (!taken.includes(`${app}-${number}`)) return `${app}-${number}`
}
