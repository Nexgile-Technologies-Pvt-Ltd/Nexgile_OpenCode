/** `programs/grpc` (BLD-11, docs/agents/grpc.md): the file from which a program makes its client, how the interface stands in the settings, and how it stands beside REST. */
import { useId, type ReactNode } from 'react'
import { addressOf, type Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { CopyText } from '../../ui/CopyText.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn } from '../../ui/time.ts'
import { GRPC_LANGUAGE_NAMES, GRPC_LANGUAGES, grpcExample, isGrpcLanguage } from '../grpc.ts'

type Look = Answer<'grpc.look'>
type On = NonNullable<Look['on']>
const CODE = 'font-mono text-mono-ui wrap-anywhere [font-variant-ligatures:none]'
/** So long before its end a certificate is marked. */
const SOON = 30 * 24 * 3_600_000

export const grpcPath = (area: string): string => areaPath(area, 'programs', 'grpc')

export function Grpc({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const known = useAnswer('grpc.look', { params: { area: area.id } })
  const { data } = known
  return (
    <Page
      title={t('programs.grpc')} known={known}
      above={
        <p className="mb-3">
          <Link to={areaPath(area.id, 'programs')} className="text-label text-link underline underline-offset-2 hover:no-underline">
            {t('programs.back')}
          </Link>
        </p>
      }
      actions={data && <IsOn on={data.on} />}
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('programs.grpc.what')}</p>
      {data && (
        <div className="grid max-w-7xl items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,6fr)]">
          <File area={area.id} look={data} />
          <div className="grid min-w-0 gap-6">
            <Settings on={data.on} />
            <Beside look={data} />
          </div>
        </div>
      )}
    </Page>
  )
}

/** For the page of the programs. It stands there while the interface is off too: no page lists what the settings file alone turns on, so nobody would hear of it. */
export function GrpcCard({ area, on }: { area: AreaOfMe; on: On | null }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="text-label-lg font-semibold">
          <Link to={grpcPath(area.id)} className="text-link underline underline-offset-2 hover:no-underline">
            {t('programs.grpc')}
          </Link>
        </h2>
        <IsOn on={on} />
      </div>
      <p className="text-label text-secondary">{t('programs.grpc.what')}</p>
      {on === null && <p className="text-label text-secondary">{t('programs.grpc.settings.off')}</p>}
    </section>
  )
}

function IsOn({ on }: { on: On | null }) {
  const { t } = useTexts()
  return on ? <Pill tone="good">{t('programs.grpc.on', { port: String(on.port) })}</Pill> : <Pill>{t('programs.grpc.off')}</Pill>
}

function File({ area, look: { file, services } }: { area: string; look: Look }) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const asked = address.query().get('language')
  const chosen = isGrpcLanguage(asked) ? asked : GRPC_LANGUAGES[0]
  const name = GRPC_LANGUAGE_NAMES[chosen]
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className={`min-w-0 font-semibold ${CODE}`}>
          {file}
        </h2>
        <ButtonLink href={address.base + addressOf('grpc.file')} download>
          {t('programs.grpc.save')}
        </ButtonLink>
      </div>
      <pre aria-label={t('programs.grpc.services')} role="group" className={`rounded-md border bg-fill-selected px-3 py-2 whitespace-pre-wrap ${CODE}`}>
        <code>{services.trimEnd()}</code>
      </pre>
      <p className="text-label text-secondary">{t('programs.grpc.file.what')}</p>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-3">
        <h3 className="text-label font-semibold">{t('programs.grpc.in', { name })}</h3>
        <Segments
          label={t('programs.libraries.language')} field="grpc-language" chosen={chosen} options={GRPC_LANGUAGES.map((language) => ({ id: language, name: GRPC_LANGUAGE_NAMES[language] }))}
          onChoose={(language) => address.go(`${grpcPath(area)}?${new URLSearchParams({ language }).toString()}`, { replace: true })}
        />
      </div>
      <CopyText
        key={chosen} text={grpcExample(chosen, area)} name={t('programs.grpc.example', { name })} label={t('programs.libraries.copy')}
        copied="programs.libraries.copied" notCopied="programs.libraries.notCopied"
      />
      <p className="text-label text-secondary">{t('programs.grpc.key')}</p>
    </section>
  )
}

function Settings({ on }: { on: On | null }) {
  const { t, language } = useTexts()
  const now = useNow()
  const id = useId()
  const until = on?.certificate ? Date.parse(on.certificate.until) : null
  const yes = (is: boolean): string => t(is ? 'programs.grpc.set.on' : 'programs.grpc.set.off')
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('programs.grpc.settings')}
      </h2>
      {on === null ? (
        <p className="text-label">{t('programs.grpc.settings.off')}</p>
      ) : (
        <>
          <dl className="divide-y text-label">
            <Line name={t('programs.grpc.port')}>{on.port}</Line>
            <Line name={t('programs.grpc.tls')}>
              {until === null ? t('programs.grpc.tls.inFront') : t('programs.grpc.tls.own', { day: dateIn(language, until) })}
              {until !== null && until - now < SOON && <> <Pill tone="bad">{t(until <= now ? 'programs.grpc.tls.over' : 'programs.grpc.tls.soon')}</Pill></>}
            </Line>
            <Line name={t('programs.grpc.programs')}>
              {!on.asksCertificates && !on.programs.some(({ shows }) => shows === 'certificate') && <p>{t('programs.grpc.programs.none')}</p>}
              {on.asksCertificates && <p>{t('programs.grpc.programs.all')}</p>}
              {on.programs.length > 0 && (
                <ul className="space-y-1">
                  {on.programs.map(({ shows, name, key, holds }) => (
                    <li key={JSON.stringify([shows, name])} className="wrap-anywhere">
                      {t(`programs.grpc.programs.${shows}`, { name: visible(name), key: visible(key) })}
                      {!holds && <> <Pill tone="bad">{t('programs.grpc.programs.noKey')}</Pill></>}
                    </li>
                  ))}
                </ul>
              )}
            </Line>
            <Line name={t('programs.grpc.reflection')}>{yes(on.reflection)}</Line>
            <Line name={t('programs.grpc.health')}>{on.health === null ? yes(false) : t('programs.grpc.health.port', { port: String(on.health) })}</Line>
          </dl>
          <p className="text-label text-secondary">{t('programs.grpc.settings.where')}</p>
        </>
      )}
    </section>
  )
}

const Line = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
    <dt>{name}</dt>
    <dd className="min-w-0 space-y-1">{children}</dd>
  </div>
)

function Beside({ look: { calls, errors } }: { look: Look }) {
  const { t } = useTexts()
  const id = useId()
  const start = calls.find(({ service, name }) => service === 'Runs' && name === 'Start')
  const fields = (count: number): string => t('programs.grpc.fields', { count })
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('programs.grpc.beside')}
      </h2>
      <Table
        isInCard look="short" label={t('programs.grpc.beside')}
        columns={[{ id: 'call', name: t('programs.grpc.call') }, { id: 'rest', name: 'REST' }, { id: 'grpc', name: 'gRPC' }, { id: 'both', name: t('programs.grpc.both') }]}
      >
        {start && (
          <Row>
            <RowName>{t('programs.grpc.start')}</RowName>
            <Cell of="rest">{fields(start.rest)}</Cell>
            <Cell of="grpc">{fields(start.grpc)}</Cell>
            <Cell of="both"><Same is={start.more.length === 0 && start.missing.length === 0} /></Cell>
          </Row>
        )}
        {errors.map(({ code, status, grpc }) => (
          <Row key={code}>
            <RowName>{code === 'too_many' ? t('programs.grpc.limit') : t('programs.grpc.noRight')}</RowName>
            <Cell of="rest">{status}</Cell>
            <Cell of="grpc"><code className={`whitespace-nowrap ${CODE}`}>{grpc}</code></Cell>
            <Cell of="both"><Pill tone="good">{t(code === 'too_many' ? 'programs.grpc.sameTime' : 'programs.grpc.same')}</Pill></Cell>
          </Row>
        ))}
      </Table>
      <details>
        <summary className="cursor-pointer text-label font-semibold">{t('programs.grpc.all', { count: calls.length })}</summary>
        <ul className="mt-2 divide-y text-label">
          {calls.map(({ service, name, route, more, missing }) => (
            <li key={`${service}.${name}`} className="space-y-1 py-2">
              <p className={`font-semibold ${CODE}`}>{service}.{name}</p>
              <p className={`text-secondary ${CODE}`}>{route}</p>
              {more.length > 0 && <p>{t('programs.grpc.more')} <code className={CODE}>{more.join(', ')}</code></p>}
              {missing.length > 0 && <p>{t('programs.grpc.missing')} <code className={CODE}>{missing.join(', ')}</code></p>}
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}

function Same({ is }: { is: boolean }) {
  const { t } = useTexts()
  return <Pill tone={is ? 'good' : 'bad'}>{t(is ? 'programs.grpc.same' : 'programs.grpc.different')}</Pill>
}
