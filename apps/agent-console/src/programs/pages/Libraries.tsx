/** The small libraries for programs that start runs (OPN-5, docs/agents/program-libraries.md): a run and its result in four languages, with the names of this area. */
import { useId } from 'react'
import { isProgramLibrary, PROGRAM_LIBRARIES, PROGRAM_LIBRARY_NAMES, PROGRAM_LIBRARY_VALUES, programExample } from '@nexgile/agent-spec/program-libraries'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { useConsole } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Link } from '../../ui/Link.tsx'
import { Segments } from '../../ui/Segments.tsx'

const VALUE = 'font-mono text-mono-ui wrap-anywhere [font-variant-ligatures:none]'

export function Libraries({ area }: { area: AreaOfMe }) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const asked = address.query().get('library')
  const chosen = isProgramLibrary(asked) ? asked : PROGRAM_LIBRARIES[0]
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('programs.libraries')}
      </h2>
      <p className="text-label text-secondary">{t('programs.libraries.what')}</p>
      <Segments
        label={t('programs.libraries.language')} field="library" chosen={chosen} options={PROGRAM_LIBRARIES.map((one) => ({ id: one, name: PROGRAM_LIBRARY_NAMES[one] }))}
        onChoose={(library) => address.go(`areas/${area.id}/programs?${new URLSearchParams({ library }).toString()}`, { replace: true })}
      />
      <CopyText
        key={chosen} text={programExample(chosen, area.id).trimEnd()} name={t('programs.libraries.example', { name: PROGRAM_LIBRARY_NAMES[chosen] })} label={t('programs.libraries.copy')}
        copied="programs.libraries.copied" notCopied="programs.libraries.notCopied"
      />
      <p className="text-label text-secondary">{t('programs.libraries.again')}</p>
      <p className="text-label text-secondary">{t('programs.libraries.yours')}</p>
      <dl className="grid gap-x-4 gap-y-1 text-label sm:grid-cols-[max-content_minmax(0,1fr)]">
        <dt className={VALUE}>{PROGRAM_LIBRARY_VALUES.address}</dt>
        <dd className={VALUE}>{(globalThis.location.origin + address.base).replace(/\/$/, '')}</dd>
        <dt className={VALUE}>{PROGRAM_LIBRARY_VALUES.key}</dt>
        <dd>
          {t('programs.libraries.key')}{' '}
          {maySee({ needs: 'people.list' }, area.roles) ? <Link to={`areas/${area.id}/access`} className="underline underline-offset-2">{t('access.title')}</Link> : t('access.title')}
        </dd>
      </dl>
    </section>
  )
}
