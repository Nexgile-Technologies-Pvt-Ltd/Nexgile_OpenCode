/** What somebody does in the system before anything can be filled in here: they make a key, or register the Runtime as a program. */
import { type Chosen, openedByFirst, openIn, rightsNeeded, rightsThere } from '@nexgile/agent-connectors/rights'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { agreePage, isInstalled, isKeyMadeThere, type PageThere, pageThere, setUpPage, type SignInWay } from '@nexgile/agent-connectors/settings'
import { type ReactNode, useId } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Notice } from '../../ui/Notice.tsx'

interface OverThereProps {
  /** Each step is a line of a list of steps, or stands by itself. */
  as: 'li' | 'div'
  app: AppDescription
  way: SignInWay
  /** What is known already of the fields of the system, such as the name of the site: it stands in the address of its page. */
  own?: Readonly<Record<string, string>>
  /** The program, as far as somebody has typed it, and where a made-up copy of the system answers. Without it, nobody types anything here. */
  typed?: { client: string; madeUp: string }
  /** What the area allows, for which rights are needed. Without it, everything of the catalogue. */
  chosen?: Chosen
}
type PropsOfWay = Omit<OverThereProps, 'way'>

export function OverThere({ way, ...props }: OverThereProps) {
  if (way === 'channel') return <OfBot {...props} />
  return way === 'service_account' ? <ServiceAccount {...props} /> : way !== 'certificate' ? <InSystem way={way} {...props} /> : isInstalled(props.app, way) ? <Installed {...props} /> : isKeyMadeThere(props.app, way) ? <KeyThere {...props} /> : <Certificate {...props} />
}

function Step({ as: As, children }: Pick<OverThereProps, 'as'> & { children: ReactNode }) {
  return <As className="space-y-2 text-label break-words">{children}</As>
}

/** The smallest key that is of use comes first. Whoever allows more reads here what the larger one has to have, and no more than that. */
function SmallestKey({ as, app, own, chosen }: PropsOfWay) {
  const { t, language } = useTexts()
  const opened = openedByFirst(app)!
  const [system, key] = [app.name, app.sign_in.key!.first!.title[language]]
  const page = <PageOf app={app} page={setUpPage(app, 'key', own)} />
  const { actions, starts } = openIn(app, chosen ?? { actions: new Set(opened), starts: new Set() })
  const isEnough = [...(actions ?? Object.keys(app.actions))].every((id) => opened.includes(id)) && (starts?.size ?? Object.keys(app.starts ?? {}).length) === 0
  if (isEnough) {
    return (
      <Step as={as}>
        <p>
          {t('connections.setUp.smallKey', { system, key, actions: opened.map((id) => app.actions[id]!.title[language]).join(', ') })} {page}
        </p>
        <p className="text-secondary">{t('connections.setUp.smallKey.more', { system })}</p>
      </Step>
    )
  }
  const words = t('connections.setUp.largerKey', { system, key })
  return (
    <Step as={as}>
      <p>
        {words} {page}
      </p>
      <CopyText text={rightsNeeded(app, chosen).join('\n')} name={words} label={t('connections.setUp.service_account.copy')} copied="connections.setUp.service_account.copied" notCopied="connections.setUp.copied.not" />
    </Step>
  )
}

function InSystem({ as, app, way, own, chosen }: PropsOfWay & { way: Exclude<SignInWay, 'channel' | 'service_account' | 'certificate'> }) {
  const { t, language } = useTexts()
  if (way === 'key' && app.sign_in.key!.first) return <SmallestKey as={as} app={app} own={own} chosen={chosen} />
  const register = (
    <Step as={as}>
      <p>
        {way === 'key' ? t('connections.setUp.makeKey', { system: app.name, key: app.sign_in.key!.title[language] }) : t('connections.setUp.program.register', { system: app.name })} <PageOf app={app} page={setUpPage(app, way, own)} />
      </p>
      {(way === 'area' || way === 'person') && (
        <ComesBack />
      )}
    </Step>
  )
  return (
    <>
      {register}
      {way === 'program' && <OfProgram as={as} app={app} chosen={chosen} />}
      <Needed as={as} app={app} way={way} chosen={chosen} />
    </>
  )
}

/** Which rights the actions need, what each is for, and who else has to agree to it: before somebody registers a program or makes a key without them. */
function Needed({ as, app, way, chosen }: Omit<PropsOfWay, 'own'> & { way: SignInWay }) {
  const { t, language } = useTexts()
  const there = rightsThere(app, way, chosen)
  if (there === null) return null
  const words = t(`connections.setUp.rights.${there.how}`, { system: app.name })
  const known = there.rights.flatMap((name) => (Object.hasOwn(app.rights, name) ? [{ name, ...app.rights[name]! }] : []))
  const forOthers = known.filter((one) => one.by_administrator).length
  return (
    <Step as={as}>
      <p>{words}</p>
      <CopyText text={there.rights.join('\n')} name={words} label={t('connections.setUp.service_account.copy')} copied="connections.setUp.service_account.copied" notCopied="connections.setUp.copied.not" />
      {forOthers > 0 && <p>{t('connections.setUp.rights.administrator', { count: forOthers, system: app.name })}</p>}
      {known.length > 0 && (
        <details>
          <summary className="flex min-h-9 items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('connections.setUp.rights.each')}</summary>
          <ul className="space-y-1 pt-1">
            {known.map(({ name, title, by_administrator, by_vendor }) => (
              <li key={name}>
                <code className="font-mono text-mono-ui wrap-anywhere">{name}</code> {title[language]}
                {by_administrator && <span className="text-muted-foreground"> · {t('connections.actions.right.administrator')}</span>}
                {by_vendor && <span className="text-muted-foreground"> · {t('connections.actions.right.vendor', { system: app.name })}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Step>
  )
}

const useCallback = (): string => `${location.origin}${useConsole().address.base}connect/callback`

/** Whoever registers a program for people who agree is asked where their browser goes after that. */
function ComesBack() {
  const { t } = useTexts()
  const callback = useCallback()
  return (
    <>
      <p>{t('connections.setUp.back')}</p>
      <code className="block rounded-md border px-3 py-2 font-mono text-mono-ui break-all select-all">{callback}</code>
    </>
  )
}

/** Which rights a program needs, for a system where they reach every mailbox. The settings name the few in which it works. */
function OfProgram({ as, app, chosen }: Omit<PropsOfWay, 'own'>) {
  const { t } = useTexts()
  if (app.acts_for === undefined) return null
  const words = t('connections.setUp.program.rights', { system: app.name })
  return (
    <Step as={as}>
      <p>{words}</p>
      <CopyText text={rightsNeeded(app, chosen, { isProgram: true, hasMailboxes: true }).join('\n')} name={words} label={t('connections.setUp.service_account.copy')} copied="connections.setUp.service_account.copied" notCopied="connections.setUp.copied.not" />
      <Notice title={t('connections.setUp.program.far.title')}>{t('connections.setUp.program.far', { system: app.name })}</Notice>
    </Step>
  )
}

/** Each system that takes a certificate takes an RSA key of this size. */
const MAKES_BOTH = 'openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 -subj "/CN=agents" -keyout key.pem -out certificate.pem'

/** The key stays with whoever looks after the Runtime, and the system gets only its certificate. */
function Certificate({ as, app, own, chosen }: PropsOfWay) {
  const { t, language } = useTexts()
  const { account, certificate_as: names } = app.sign_in.certificate!
  return (
    <>
      <Step as={as}>
        <p>{t('connections.setUp.certificate.make', { system: app.name })}</p>
        <CopyText text={MAKES_BOTH} name={t('connections.setUp.certificate.make', { system: app.name })} label={t('connections.setUp.certificate.copy')} copied="connections.setUp.certificate.copied" notCopied="connections.setUp.copied.not" />
        {names && <p>{t('connections.setUp.certificate.both')}</p>}
      </Step>
      <Step as={as}>
        {t('connections.setUp.certificate.register', { system: app.name })} <PageOf app={app} page={setUpPage(app, 'certificate', own)} />
      </Step>
      {account && <Step as={as}>{t('connections.setUp.certificate.account', { account: account.title[language] })}</Step>}
      <OfProgram as={as} app={app} chosen={chosen} />
      <Needed as={as} app={app} way="certificate" chosen={chosen} />
    </>
  )
}

/** The system makes the key of the program and shows it once, and the user as whom it works agrees to that on a page of the system. */
function KeyThere({ as, app, own, typed }: PropsOfWay) {
  const { t, language } = useTexts()
  const { account, makes_key: button = '' } = app.sign_in.certificate!
  const page = agreePage(app, { own, client: typed?.client, callback: useCallback(), madeUp: typed?.madeUp })
  return (
    <>
      <Step as={as}>
        <p>
          {t('connections.setUp.keyThere.register', { system: app.name, button })} <PageOf app={app} page={setUpPage(app, 'certificate', own)} />
        </p>
        {page && <ComesBack />}
      </Step>
      {account && !page && <Step as={as}>{t('connections.setUp.certificate.account', { account: account.title[language] })}</Step>}
      {page && (
        <Step as={as}>
          <p>{t('connections.setUp.agree', { system: app.name })}</p>
          {typed && page.isExample ? (
            <p className="text-muted-foreground">{t('connections.setUp.agree.notYet', { system: app.name })}</p>
          ) : (
            <CopyText text={page.address} name={t('connections.setUp.agree.address')} label={t('connections.setUp.agree.copy')} copied="connections.setUp.agree.copied" notCopied="connections.setUp.copied.not" />
          )}
          <p>{t('connections.setUp.agree.after')}</p>
        </Step>
      )}
    </>
  )
}

/** The system makes the key of its app, and gives it out once. */
function Installed({ as, app, own, chosen }: PropsOfWay) {
  const { t, language } = useTexts()
  return (
    <>
      <Step as={as}>
        {t('connections.setUp.installed.register', { system: app.name })} <PageOf app={app} page={setUpPage(app, 'certificate', own)} />
      </Step>
      <Needed as={as} app={app} way="certificate" chosen={chosen} />
      <Step as={as}>{t('connections.setUp.installed.install', { account: app.sign_in.certificate!.account!.title[language] })}</Step>
    </>
  )
}

/** Its key can reach everybody over there, so the page says it before somebody makes one. */
function ServiceAccount({ as, app, own, chosen }: PropsOfWay) {
  const { t, language } = useTexts()
  const { title, from } = app.sign_in.service_account!
  const id = useId()
  return (
    <>
      <Step as={as}>
        <span id={`${id}-make`}>{t('connections.setUp.service_account.make', { system: app.name, key: title[language] })}</span> <PageOf app={app} of={`${id}-make`} page={pageThere(app, from, own)} />
      </Step>
      <Step as={as}>
        <p>
          <span id={`${id}-allow`}>{t('connections.setUp.service_account.allow', { system: app.name })}</span> <PageOf app={app} of={`${id}-allow`} page={setUpPage(app, 'service_account', own)} />
        </p>
        <CopyText text={rightsNeeded(app, chosen).join(',\n')} name={t('connections.setUp.service_account.allow', { system: app.name })} label={t('connections.setUp.service_account.copy')} copied="connections.setUp.service_account.copied" notCopied="connections.setUp.copied.not" />
        <Notice title={t('connections.setUp.service_account.far.title')}>{t('connections.setUp.service_account.far', { system: app.name })}</Notice>
      </Step>
    </>
  )
}

/** The channel has its key already. What the bot may do over there is less than these actions need, as long as it only answers people. */
function OfBot({ as, app, own, chosen }: PropsOfWay) {
  const { t } = useTexts()
  const rights = rightsNeeded(app, chosen, { isProgram: true })
  return (
    <>
      <Step as={as}>{t('connections.setUp.channel.first', { system: app.name })}</Step>
      {rights.length > 0 && (
        <Step as={as}>
          <p>
            {t('connections.setUp.channel.rights', { system: app.name })} <PageOf app={app} page={pageThere(app, app.rights_page, own)} />
          </p>
          <CopyText text={rights.join(',\n')} name={t('connections.setUp.channel.rights', { system: app.name })} label={t('connections.setUp.service_account.copy')} copied="connections.setUp.service_account.copied" notCopied="connections.setUp.copied.not" />
        </Step>
      )}
    </>
  )
}

/** At some systems the page is one of the company's own: before anybody has said the name of the site, its address can only be shown with an example. `of`: the sentence that tells it apart. */
function PageOf({ app, of, page: { address, isExample } }: { app: AppDescription; of?: string; page: PageThere }) {
  const { t } = useTexts()
  if (isExample || !address.startsWith('https://') || !URL.canParse(address)) return <>{t('connections.setUp.ownPage', { system: app.name, address })}</>
  return (
    <a href={address} target="_blank" rel="noreferrer" aria-describedby={of} className="underline underline-offset-2">
      {t('connections.setUp.page', { system: app.name })}
    </a>
  )
}
