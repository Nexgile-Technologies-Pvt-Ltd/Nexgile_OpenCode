/** The small libraries for programs that start runs (OPN-5, RDY-5, docs/agents/program-libraries.md): the one line that installs one, a run and its result in four languages, and which version goes with which Runtime. */
import { useId } from 'react'
import { isProgramLibrary, memoryExample, PROGRAM_LIBRARIES, PROGRAM_LIBRARIES_FILES, PROGRAM_LIBRARY_NAMES, PROGRAM_LIBRARY_VALUES, programExample } from '@nexgile/agent-spec/program-libraries'
import type { Answer } from '../../api/client.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'

type Found = Answer<'libraries.get'>
const VALUE = 'font-mono text-mono-ui wrap-anywhere [font-variant-ligatures:none]'

/** `found`: null when the Runtime did not say it. Then the card shows what it always knows. */
export function Libraries({ area, found }: { area: AreaOfMe; found: Found | null }) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const asked = address.query().get('library')
  const chosen = isProgramLibrary(asked) ? asked : PROGRAM_LIBRARIES[0]
  const name = PROGRAM_LIBRARY_NAMES[chosen]
  const one = found?.libraries.find(({ language }) => language === chosen)
  const others = found?.libraries.filter(({ language, line }) => language !== chosen && line !== null) ?? []
  const access = maySee({ needs: 'people.list' }, area.roles) ? <Link to={`areas/${area.id}/access`} className="underline underline-offset-2">{t('access.title')}</Link> : t('access.title')
  const file = <a href={PROGRAM_LIBRARIES_FILES} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">{t('programs.libraries.file.take')}</a>
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('programs.libraries')}
        </h2>
        <Segments
          label={t('programs.libraries.language')} field="library" chosen={chosen} options={PROGRAM_LIBRARIES.map((language) => ({ id: language, name: PROGRAM_LIBRARY_NAMES[language] }))}
          onChoose={(library) => address.go(`areas/${area.id}/programs?${new URLSearchParams({ library }).toString()}`, { replace: true })}
        />
      </div>
      <p className="text-label text-secondary">{t('programs.libraries.what')}</p>
      {one?.line && (
        <CopyText
          key={`${chosen} line`} text={one.line} name={t('programs.libraries.line', { name })} label={t('programs.libraries.copy.line')} copied="programs.libraries.copied.line" notCopied="programs.libraries.notCopied.line"
          beside={
            <>
              <Pill tone="good">{found!.runtime === null ? t('programs.libraries.newest', { version: found!.version! }) : t('programs.libraries.fits', { version: found!.version!, runtime: found!.runtime })}</Pill>
              <span className="text-label text-secondary">{t('programs.libraries.from', { registry: one.registry })}</span>
            </>
          }
        />
      )}
      {found?.version === null && (
        <p className="text-label">
          {found.isAtRegistries && found.runtime !== null ? t('programs.libraries.noneFits', { runtime: found.runtime }) : t('programs.libraries.none')} {file}.
        </p>
      )}
      <CopyText
        key={chosen} text={programExample(chosen, area.id).trimEnd()} name={t('programs.libraries.example', { name })} label={t('programs.libraries.copy')}
        copied="programs.libraries.copied" notCopied="programs.libraries.notCopied"
      />
      <p className="text-label text-secondary">{t('programs.libraries.again')}</p>
      <p className="text-label text-secondary">{t('programs.libraries.yours')}</p>
      <dl className="grid gap-x-4 gap-y-1 text-label sm:grid-cols-[max-content_minmax(0,1fr)]">
        <dt className={VALUE}>{PROGRAM_LIBRARY_VALUES.address}</dt>
        <dd className={VALUE}>{(globalThis.location.origin + address.base).replace(/\/$/, '')}</dd>
        <dt className={VALUE}>{PROGRAM_LIBRARY_VALUES.key}</dt>
        <dd>
          {t('programs.libraries.key')} {access}
        </dd>
      </dl>
      {area.features?.includes('memory') && (
        <section aria-labelledby={`${id}-memory`} className="space-y-3 border-t pt-3">
          <h3 id={`${id}-memory`} className="text-label font-semibold">
            {t('programs.libraries.memory')}
          </h3>
          <p className="text-label text-secondary">{t('programs.libraries.memory.what')}</p>
          <CopyText
            key={`${chosen} memory`} text={memoryExample(chosen, area.id).trimEnd()} name={t('programs.libraries.memory.example', { name })} label={t('programs.libraries.memory.copy')}
            copied="programs.libraries.copied" notCopied="programs.libraries.notCopied"
          />
          <p className="text-label text-secondary">{t('programs.libraries.memory.again')}</p>
          <p className="text-label">
            {t('programs.libraries.memory.key', { kind: t('role.memory') })} {access}
          </p>
        </section>
      )}
      {others.length > 0 && (
        <Table
          isInCard look="short" label={t('programs.libraries.others')}
          columns={[{ id: 'language', name: t('programs.libraries.others.language') }, { id: 'line', name: t('programs.libraries.others.line') }, { id: 'registry', name: t('programs.libraries.others.registry') }]}
        >
          {others.map(({ language, line, registry }) => (
            <Row key={language}>
              <RowName className="whitespace-nowrap">{PROGRAM_LIBRARY_NAMES[language]}</RowName>
              <Cell of="line"><code className={VALUE}>{line}</code></Cell>
              <Cell of="registry" className="whitespace-nowrap">{registry}</Cell>
            </Row>
          ))}
        </Table>
      )}
      {found?.version && (
        <p className="text-label">
          <strong className="font-semibold">{t('programs.libraries.file')}</strong> {file}, {t('programs.libraries.file.then')}
        </p>
      )}
    </section>
  )
}

const TONES: Readonly<Record<Found['versions'][number]['state'], PillTone>> = { newest: 'good', supported: 'none', wrong: 'bad' }

export function LibraryVersions({ versions }: Pick<Found, 'versions'>) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('programs.libraries.versions')}
      </h2>
      <Table
        isInCard look="short" label={t('programs.libraries.versions')}
        columns={[{ id: 'library', name: t('programs.libraries.versions.library') }, { id: 'runtime', name: t('programs.libraries.versions.runtime') }, { id: 'state', name: t('programs.libraries.versions.state') }]}
      >
        {versions.map(({ library, runtimes, state, why }) => (
          <Row key={library}>
            <RowName>{library}</RowName>
            <Cell of={runtimes ? 'runtime' : undefined}>{runtimes && t('programs.libraries.versions.runtimes', runtimes)}</Cell>
            <Cell>
              <Pill tone={TONES[state]}>{t(`programs.libraries.versions.state.${state}`)}</Pill>
              {why && <p className="mt-1 text-secondary">{visible(why)}</p>}
            </Cell>
          </Row>
        ))}
      </Table>
    </section>
  )
}
