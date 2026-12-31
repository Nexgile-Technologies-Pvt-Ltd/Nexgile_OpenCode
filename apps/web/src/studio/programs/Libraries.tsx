/** The card "Get the library" (OPN-5, RDY-5): the one line that installs one, a run and its result in four languages, and what such a program needs. */
import { type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen } from 'lucide-react'
import {
  INSTALL_LINES, librariesFor, LIBRARY_REGISTRIES, type LibraryLine, type LibraryRelease, memoryExample, PROGRAM_LIBRARIES, PROGRAM_LIBRARIES_FILES, PROGRAM_LIBRARIES_GUIDE, PROGRAM_LIBRARY_NAMES, PROGRAM_LIBRARY_VALUES, programExample,
  type ProgramLibrary,
} from '@nexgile/agent-spec/program-libraries'
import { CARD, SECTION_TITLE } from '../layout'
import { CODE, CopiedLine, CopyButton, ExampleTabs, LINK, type Copied } from './parts'

/** A browser breaks a line behind `--` too, and `--version` is one word. */
const inWords = (line: string): ReactNode => line.split(/(--\w+)/).map((part) => (part.startsWith('--') ? <span key={part} className="whitespace-nowrap">{part}</span> : part))

/** `releases`: what is at the public registries. Studio is a page for every Runtime, so it names the newest. `hasMemory`: also how a program tells agents what it knows (REM-4). */
export function Libraries({ open, onOpen, releases, hasMemory = false }: { open: ProgramLibrary; onOpen(library: ProgramLibrary): void; releases?: readonly LibraryRelease[]; hasMemory?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<Copied>(null)
  const name = t('studio.programs.libraries.example', { name: PROGRAM_LIBRARY_NAMES[open] })
  const lineName = t('studio.programs.libraries.line', { name: PROGRAM_LIBRARY_NAMES[open] })
  const memoryName = t('studio.programs.libraries.memoryExample', { name: PROGRAM_LIBRARY_NAMES[open] })
  const { version } = librariesFor(null, releases)
  const line = version === null ? null : INSTALL_LINES[open](version)
  const file = <a href={PROGRAM_LIBRARIES_FILES} target="_blank" rel="noreferrer noopener" className={`${LINK} underline`} data-programs-libraries-file="">{t('studio.programs.libraries.fileTake')}<span className="sr-only"> {t('studio.programs.build.newTab')}</span></a>
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-programs-libraries={open}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.programs.libraries.title')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.programs.libraries.text')}</p>
      <ExampleTabs
        id={id} names={PROGRAM_LIBRARIES} open={open} nameOf={(library) => PROGRAM_LIBRARY_NAMES[library]}
        onOpen={(library) => {
          setCopied(null)
          onOpen(library)
        }}
      />
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${open}`} className="flex min-w-0 flex-col gap-3">
        {line === null ? <p className="text-label-sm" data-programs-libraries-none="">{t('studio.programs.libraries.none')} {file}.</p> : (
          <>
            <div className="flex min-w-0 items-start gap-2">
              <pre dir="ltr" role="group" aria-label={lineName} className="min-w-0 flex-1 whitespace-pre-wrap rounded-lg border border-border bg-sunken px-3 py-2 text-start font-mono text-label-sm wrap-anywhere [font-variant-ligatures:none]" data-programs-library-line=""><code>{inWords(line)}</code></pre>
              <CopyButton text={line} name="library-line" label={t('studio.programs.build.copyThis', { name: lineName })} copied={copied} onCopied={setCopied} />
            </div>
            <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-secondary"><Mark tone="good">{t('studio.programs.libraries.newest', { version })}</Mark>{t('studio.programs.libraries.from', { registry: LIBRARY_REGISTRIES[open] })}</p>
          </>
        )}
        <div className="flex min-w-0 flex-col items-start gap-2">
          <pre key={open} dir="ltr" tabIndex={0} role="region" aria-label={name} className={`${CODE} w-full`} data-programs-library=""><code>{programExample(open)}</code></pre>
          <CopyButton text={programExample(open)} name="library" label={t('studio.programs.build.copyThis', { name })} copied={copied} onCopied={setCopied} />
        </div>
        {hasMemory && (
          <section aria-labelledby={`${id}-memory`} className="flex min-w-0 flex-col items-start gap-2 border-t border-border pt-3" data-programs-memory="">
            <h3 id={`${id}-memory`} className="text-label font-semibold">{t('studio.programs.libraries.memory')}</h3>
            <p className="text-label-sm text-secondary">{t('studio.programs.libraries.memoryText')}</p>
            <pre key={open} dir="ltr" tabIndex={0} role="region" aria-label={memoryName} className={`${CODE} w-full`} data-programs-memory-example=""><code>{memoryExample(open)}</code></pre>
            <CopyButton text={memoryExample(open)} name="memory" label={t('studio.programs.build.copyThis', { name: memoryName })} copied={copied} onCopied={setCopied} />
            <p className="text-label-sm text-secondary">{t('studio.programs.libraries.memoryAgain')} {t('studio.programs.libraries.memoryKey')}</p>
          </section>
        )}
        <CopiedLine copied={copied} />
      </div>
      <p className="text-label-sm text-secondary">{t('studio.programs.libraries.again')}</p>
      <p className="text-label-sm text-secondary">
        {t('studio.programs.libraries.needs')} <code dir="ltr" className="font-mono wrap-anywhere">{PROGRAM_LIBRARY_VALUES.address}</code>, <code dir="ltr" className="font-mono wrap-anywhere">{PROGRAM_LIBRARY_VALUES.key}</code>.{' '}
        {t('studio.programs.libraries.noToken')}
      </p>
      {line !== null && <p className="text-label-sm"><strong className="font-semibold">{t('studio.programs.libraries.file')}</strong> {file}, {t('studio.programs.libraries.fileThen')}</p>}
      <a href={PROGRAM_LIBRARIES_GUIDE} target="_blank" rel="noreferrer noopener" className={`${LINK} w-fit`} data-programs-libraries-guide=""><BookOpen aria-hidden="true" className="size-4 shrink-0" />{t('studio.programs.libraries.guide')}<span className="sr-only"> {t('studio.programs.build.newTab')}</span></a>
    </section>
  )
}

const TONES = { good: 'border-success/40 bg-success/10 text-[color:var(--success-text)]', plain: 'border-border bg-sunken text-foreground', bad: 'border-destructive/40 bg-raised text-destructive' } as const
const Mark = ({ tone, children }: { tone: keyof typeof TONES; children: string }) => <span className={`inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-label-sm font-medium ${TONES[tone]}`}>{children}</span>

const STATES = { newest: ['good', 'studio.programs.libraries.versionsNewest'], supported: ['plain', 'studio.programs.libraries.versionsSupported'], wrong: ['bad', 'studio.programs.libraries.versionsWrong'] } as const satisfies Record<LibraryLine['state'], readonly [keyof typeof TONES, string]>
const CELL = 'py-2 pe-3 text-start align-top font-normal last:pe-0'

/** The card "Which library for which Runtime". There is none while no registry has any. */
export function LibraryVersions({ releases }: { releases?: readonly LibraryRelease[] }) {
  const { t } = useTranslation()
  const id = useId()
  const { lines } = librariesFor(null, releases)
  if (lines.length === 0) return null
  return (
    <section aria-labelledby={id} className={CARD} data-programs-library-versions={lines.length}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.programs.libraries.versions')}</h2>
      <table aria-labelledby={id} className="w-full border-collapse text-label-sm">
        <thead>
          <tr className="border-b border-border text-secondary">
            <th scope="col" className={CELL}>{t('studio.programs.libraries.versionsLibrary')}</th>
            <th scope="col" className={CELL}>{t('studio.programs.libraries.versionsRuntime')}</th>
            <th scope="col" className={CELL}>{t('studio.programs.libraries.versionsState')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ library, runtimes, state, why }) => (
            <tr key={library} className="border-b border-border last:border-b-0">
              <th scope="row" className={CELL}>{library}</th>
              <td className={CELL}>{runtimes && t('studio.programs.libraries.versionsRuntimes', { from: runtimes[0], to: runtimes[1] })}</td>
              <td className={`${CELL} wrap-anywhere`}><Mark tone={STATES[state][0]}>{t(STATES[state][1])}</Mark>{why && <p className="mt-1 text-secondary">{why}</p>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
