/** The lines that whoever looks after the Runtime writes into its settings file for another connection to this system, and what comes before and after them. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { setUpPage, settingsText, type SignInWay, waysOf } from '@nexgile/agent-connectors/settings'
import { useId, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'

/** `taken`: the names that the area has already. */
export function SetUp({ app, taken }: { app: AppDescription; taken: readonly string[] }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const id = useId()
  const ways = waysOf(app)
  const [way, setWay] = useState<SignInWay>(ways[0]!)
  const name = nameFor(app.id, taken)
  const page = setUpPage(app, way)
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
        <li className="space-y-2">
          <p className="break-words">
            {t(way === 'key' ? 'connections.setUp.makeKey' : way === 'program' ? 'connections.setUp.program.register' : 'connections.setUp.back', { system: app.name, ...(way === 'key' && { key: app.sign_in.key!.title[language] }) })}{' '}
            {page.isExample ? (
              t('connections.setUp.ownPage', { system: app.name, address: page.address })
            ) : (
              <a href={page.address} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {t('connections.setUp.page', { system: app.name })}
              </a>
            )}
          </p>
          {(way === 'area' || way === 'person') && <code className="block rounded-md border px-3 py-2 font-mono text-mono-ui break-all select-all">{`${location.origin}${address.base}connect/callback`}</code>}
        </li>
        <li className="space-y-2">
          <p>{t('connections.setUp.lines')}</p>
          <CopyText text={settingsText(app, { name, way })} name={t('connections.setUp')} label={t('connections.setUp.copy')} copied="connections.setUp.copied" notCopied="connections.setUp.copied.not" />
        </li>
        <li>{t(`connections.setUp.then.${way}`)}</li>
      </ol>
    </section>
  )
}

/** The name of the system, or with a number behind it when the area has that already. */
export function nameFor(app: string, taken: readonly string[]): string {
  if (!taken.includes(app)) return app
  for (let number = 2; ; number++) if (!taken.includes(`${app}-${number}`)) return `${app}-${number}`
}
