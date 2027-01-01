/**
 * The services of the company's cloud that look at texts (SAF-6): which ones the settings file knows, how long they take, what follows when one finds
 * something or does not answer, a test with two made-up texts, and what it finds beside the Runtime.
 */
import { useId, useState } from 'react'
import type { Answer, ApiError } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { ProofLine } from '../proofs/ProofLine.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Said } from '../ui/Voice.tsx'
import { AwayField, CheckServers, type ChecksOfArea, type OfServer, Places } from './CheckServers.tsx'
import { ComparedFinds } from './ComparedFinds.tsx'
import { kindsInWords } from './kinds.ts'
import { CLOUDS, findsPeopleOnly, type Found, FOUNDS, isCloud, isLooserFound } from './own-checks.ts'

const WORDS = { none: 'content.clouds.none', about: 'content.clouds.about', more: 'content.clouds.more', save: 'content.clouds.save.title' } as const

export function CloudChecks(props: ChecksOfArea) {
  const { t } = useTexts()
  const { area } = props
  const isTester = area.roles.includes('administrator')
  return (
    <section aria-labelledby="cloud-checks" className="min-w-0 rounded-lg border bg-paper px-4 pt-3 pb-4">
      <h3 id="cloud-checks" className="mb-2 font-medium">
        {t('content.clouds')}
      </h3>
      <CheckServers
        {...props}
        isHere={isCloud}
        kinds={CLOUDS}
        words={WORDS}
        beside={({ server: { ms }, check }) => check && ms !== null && <span className="text-label font-normal text-secondary">{t('content.clouds.ms', { ms })}</span>}
        details={(of) => ((of.check && of.change) || isTester ? <Details key={of.server.id} {...of} area={area.id} isTester={isTester} /> : null)}
        note={isTester ? t('content.clouds.test.about') : undefined}
      />
    </section>
  )
}

function Details({ area, isTester, ...of }: OfServer & { area: string; isTester: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const { server, check, file, change } = of
  const isOfPeople = findsPeopleOnly(server)
  return (
    <div role="group" aria-labelledby={id} className="space-y-3 border-t border-subtle pt-3 first:border-t-0 first:pt-0">
      <p id={id} className="font-medium break-words">
        {visible(server.name)}
      </p>
      <Places {...of} />
      {server.finds.length > 0 && (
        <p className="break-words">
          {t(isOfPeople ? 'content.clouds.finds' : 'content.clouds.finds.there', { kinds: kindsInWords(texts, server.finds) })} {isOfPeople && <span className="text-secondary">{t('content.clouds.finds.about')}</span>}
        </p>
      )}
      {check && change && (
        <>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            {!isOfPeople && (
              <div className="min-w-0">
                <label htmlFor={`${id}-found`} className="mb-1 block">
                  {t('content.clouds.found')}
                </label>
                <select id={`${id}-found`} aria-describedby={`${id}-about`} value={check.found} onChange={(event) => change({ found: event.target.value as Found })} className={FIELD}>
                  {FOUNDS.map((found) => (
                    <option key={found} value={found} disabled={file !== null && isLooserFound(file.found, found)}>
                      {t(`content.harm.rule.${found}`)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="min-w-0">
              <label htmlFor={`${id}-away`} className="mb-1 block">
                {t('content.clouds.away')}
              </label>
              <AwayField {...of} id={`${id}-away`} />
            </div>
          </div>
          {!isOfPeople && (
            <p id={`${id}-about`} className="text-secondary">
              {t('content.clouds.found.about')}
            </p>
          )}
        </>
      )}
      {isTester && <TestCloud area={area} server={server} />}
      {isTester && server.finds.length > 0 && <ComparedFinds area={area} server={server} />}
      {isTester && <ProofLine area={area} kind="cloud-check" name={server.id} />}
    </div>
  )
}

type Tested = Answer<'checks.test'>

/** Two texts that are made up go to the service. Nothing is changed, so a second time does no harm. */
function TestCloud({ area, server }: { area: string; server: OfServer['server'] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { id, name } = server
  const isOfPeople = findsPeopleOnly(server)
  const [state, setState] = useState<'idle' | 'asks' | { tested: Tested } | Lost | ApiError>('idle')
  const test = async (): Promise<void> => {
    setState('asks')
    try {
      setState({ tested: await client('checks.test', { params: { area, check: id } }) })
    } catch (error) {
      setState(failureOf(error))
    }
  }
  const tested = typeof state === 'object' && 'tested' in state ? state.tested : null
  const named = (found: readonly string[]): string => (found.length === 0 ? t('content.clouds.test.nothing') : new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(found.map(visible)))
  return (
    <div className="flex flex-col items-start gap-2">
      <Button aria-label={t('content.clouds.test.of', { name: visible(name) })} disabled={state === 'asks'} onClick={() => void test()}>
        {t('content.clouds.test')}
      </Button>
      <Said isResult when={state} className="empty:hidden">
        {state === 'asks' ? t('content.clouds.test.asks') : tested?.isAnswered ? [t('content.clouds.test.ms', { ms: tested.ms }), t(isOfPeople ? 'content.clouds.test.nobody' : 'content.clouds.test.harmless', { found: named(tested.harmless) }), t(isOfPeople ? 'content.clouds.test.somebody' : 'content.clouds.test.harmful', { found: named(tested.harmful) })].join(' ') : null}
      </Said>
      <div role="alert" className="empty:hidden">
        {tested?.isAnswered && tested.harmful.length === 0 && <Notice kind="bad">{t(isOfPeople ? 'content.clouds.test.missed.people' : 'content.clouds.test.missed')}</Notice>}
        {tested && !tested.isAnswered && (
          <Notice kind="bad" title={t('content.clouds.test.failed')}>
            <p lang="en" className="break-words">
              {visible(tested.why)}
            </p>
          </Notice>
        )}
        {state instanceof Lost && <Notice kind="bad">{t('content.clouds.test.unsure')}</Notice>}
      </div>
      {state !== 'idle' && state !== 'asks' && !tested && !(state instanceof Lost) && <ErrorNotice error={state as ApiError} />}
    </div>
  )
}
