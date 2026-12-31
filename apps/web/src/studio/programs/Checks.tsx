/** The card "Checks for a program with a model of its own" (GRD-6): the request to a Runtime in five ways, as the Console of an area shows it with its own policies. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen } from 'lucide-react'
import { GUARD_EXAMPLE_WAYS, GUARD_GUIDE, guardExample, type GuardExampleWay, PROGRAM_LIBRARY_NAMES } from '@nexgile/agent-spec/program-libraries'
import { CARD, SECTION_TITLE } from '../layout'
import { CODE, CopiedLine, CopyButton, ExampleTabs, LINK, type Copied } from './parts'

const nameOf = (way: GuardExampleWay): string => (way === 'curl' ? 'cURL' : PROGRAM_LIBRARY_NAMES[way])

export function Checks() {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<GuardExampleWay>('curl')
  const [copied, setCopied] = useState<Copied>(null)
  const name = t('studio.programs.libraries.example', { name: nameOf(open) })
  const code = guardExample(open, 'prompt')
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-programs-checks={open}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.programs.checks.title')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.programs.checks.text')}</p>
      <ExampleTabs
        id={id} names={GUARD_EXAMPLE_WAYS} open={open} nameOf={nameOf}
        onOpen={(way) => {
          setCopied(null)
          setOpen(way)
        }}
      />
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${open}`} className="flex min-w-0 flex-col items-start gap-2">
        <pre key={open} dir="ltr" tabIndex={0} role="region" aria-label={name} className={`${CODE} w-full`} data-programs-check=""><code>{code}</code></pre>
        <CopyButton text={code} name="checks" label={t('studio.programs.build.copyThis', { name })} copied={copied} onCopied={setCopied} />
        <CopiedLine copied={copied} />
      </div>
      <p className="text-label-sm text-secondary">{t('studio.programs.checks.back')}</p>
      <p className="text-label-sm text-secondary">{t('studio.programs.checks.where')}</p>
      <a href={GUARD_GUIDE} target="_blank" rel="noreferrer noopener" className={`${LINK} w-fit`} data-programs-checks-guide=""><BookOpen aria-hidden="true" className="size-4 shrink-0" />{t('studio.programs.checks.guide')}</a>
    </section>
  )
}
