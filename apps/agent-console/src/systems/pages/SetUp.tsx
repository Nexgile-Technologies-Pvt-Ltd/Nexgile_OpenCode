/** How somebody sets up another connection to this system: on a page, or with the lines that whoever looks after the Runtime writes into its settings file. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { isInstalled, isKeyMadeThere, settingsText, type SignInWay, waysOf } from '@nexgile/agent-connectors/settings'
import { useId, useState } from 'react'
import { addPath } from '../../connections/address.ts'
import { freeName } from '../../connections/names.ts'
import { mayConnect } from '../../http-services/address.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { ConnectNow } from './ConnectNow.tsx'
import { OverThere } from './OverThere.tsx'

interface SetUpProps {
  app: AppDescription
  /** The names that the area has already. */
  taken: readonly string[]
}

export function SetUp({ area, ...props }: SetUpProps & { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  const mayAdd = mayConnect(area)
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} className="text-title">
        {t('connections.setUp.title')}
      </h2>
      {mayAdd ? (
        <>
          {props.app.sign_in.none ? (
            <>
              <p className="text-label">{t('connections.now.more', { system: props.app.name })}</p>
              <ConnectNow area={area.id} app={props.app} onDone={(name) => document.getElementById(`account-${name}`)?.focus()} />
            </>
          ) : (
            <>
              <p className="text-label">{t('connect.app.here.more')}</p>
              <LinkButton look="main" to={addPath(area.id, { kind: 'app', app: props.app.id })}>
                {t('connect.app.here')}
              </LinkButton>
            </>
          )}
          <details>
            <summary className="flex min-h-9 items-center text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('connect.app.file')}</summary>
            <div className="space-y-4 pt-2">
              <InFile {...props} />
            </div>
          </details>
        </>
      ) : (
        <>
          {maySee({ needs: 'connections.save' }, area.roles) && (
            <div className="text-label">
              <SettingsOff area={area} says="connect.closed.off" />
            </div>
          )}
          <InFile {...props} />
        </>
      )}
    </section>
  )
}

function InFile({ app, taken }: SetUpProps) {
  const { t } = useTexts()
  const id = useId()
  const ways = waysOf(app)
  const [way, setWay] = useState<SignInWay>(ways[0]!)
  const name = freeName(app.id, taken)
  return (
    <>
      <fieldset>
        <legend className="mb-1 text-label font-medium">{t('connections.setUp.how')}</legend>
        {ways.map((one) => (
          <label key={one} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={id} className="mt-0.5 size-4 shrink-0" checked={way === one} onChange={() => setWay(one)} />
            <span className="min-w-0 break-words">{t(isInstalled(app, one) ? 'connections.setUp.installed' : isKeyMadeThere(app, one) ? 'connections.setUp.keyThere' : `connections.setUp.${one}`, { system: app.name })}</span>
          </label>
        ))}
      </fieldset>
      <ol className="list-decimal space-y-4 ps-5 text-label">
        <OverThere as="li" app={app} way={way} />
        <li className="space-y-2">
          <p>{t('connections.setUp.lines')}</p>
          <CopyText text={settingsText(app, { name, way })} name={t('connections.setUp.title')} label={t('connections.setUp.copy')} copied="connections.setUp.copied" notCopied="connections.setUp.copied.not" />
        </li>
        <li>{t(`connections.setUp.then.${isKeyMadeThere(app, way) ? 'program' : way}`)}</li>
      </ol>
    </>
  )
}
