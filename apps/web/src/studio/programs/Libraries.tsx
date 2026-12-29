/** The card "Libraries for your programs" (OPN-5): a run and its result in four languages, and what such a program needs. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen } from 'lucide-react'
import { PROGRAM_LIBRARIES, PROGRAM_LIBRARIES_GUIDE, PROGRAM_LIBRARY_NAMES, PROGRAM_LIBRARY_VALUES, programExample, type ProgramLibrary } from '@nexgile/agent-spec/program-libraries'
import { CARD, SECTION_TITLE } from '../layout'
import { CODE, CopiedLine, CopyButton, ExampleTabs, LINK, type Copied } from './parts'

export function Libraries({ open, onOpen }: { open: ProgramLibrary; onOpen(library: ProgramLibrary): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<Copied>(null)
  const name = t('studio.programs.libraries.example', { name: PROGRAM_LIBRARY_NAMES[open] })
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-programs-libraries={open}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.programs.libraries.title')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.programs.libraries.text')}</p>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <ExampleTabs
          id={id} names={PROGRAM_LIBRARIES} open={open} nameOf={(library) => PROGRAM_LIBRARY_NAMES[library]}
          onOpen={(library) => {
            setCopied(null)
            onOpen(library)
          }}
        />
        <CopyButton text={programExample(open)} name="library" label={t('studio.programs.build.copyThis', { name })} copied={copied} onCopied={setCopied} />
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${open}`} className="flex min-w-0 flex-col gap-3">
        <pre key={open} dir="ltr" tabIndex={0} role="region" aria-label={name} className={CODE} data-programs-library=""><code>{programExample(open)}</code></pre>
        <CopiedLine copied={copied} />
      </div>
      <p className="text-label-sm text-secondary">{t('studio.programs.libraries.again')}</p>
      <p className="text-label-sm text-secondary">
        {t('studio.programs.libraries.needs')} <code dir="ltr" className="font-mono wrap-anywhere">{PROGRAM_LIBRARY_VALUES.address}</code>, <code dir="ltr" className="font-mono wrap-anywhere">{PROGRAM_LIBRARY_VALUES.key}</code>.{' '}
        {t('studio.programs.libraries.noToken')}
      </p>
      <a href={PROGRAM_LIBRARIES_GUIDE} target="_blank" rel="noreferrer noopener" className={`${LINK} w-fit`} data-programs-libraries-guide=""><BookOpen aria-hidden="true" className="size-4 shrink-0" />{t('studio.programs.libraries.guide')}<span className="sr-only"> {t('studio.programs.build.newTab')}</span></a>
    </section>
  )
}
