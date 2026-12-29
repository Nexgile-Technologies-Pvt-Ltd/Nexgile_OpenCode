/**
 * QAL-2: a rule and the lines of code it rests on are known to say different things: what stands in the place of "still right" until the two
 * agree, with the way to the difference, where a person says which side is right.
 */
import { useTranslation } from 'react-i18next'
import type { SourceDifference } from '@nexgile/platform-client'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import { differencePath } from '../paths'

const WORDS: Record<SourceDifference['state'], string> = {
  open: 'specs.sources.difference.open',
  asked: 'specs.sources.difference.open',
  code_wrong: 'specs.sources.difference.codeWrong',
  text_wrong: 'specs.sources.difference.textWrong',
}

export function SourceDifferenceLine({ difference: { projectKey, number, question, state } }: { difference: SourceDifference }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const waits = state === 'open' || state === 'asked'
  return (
    <div className="flex min-w-0 flex-col gap-1 border-l-2 border-accent-solid pl-2" data-source-difference={number} data-source-difference-state={state}>
      <p className="font-medium">{t(WORDS[state])}</p>
      <p className="min-w-0 wrap-anywhere" dir="auto">{question}</p>
      {org && (
        <ShellLink href={differencePath(org.slug, projectKey, number)} className="w-fit rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-source-difference-link="">
          {t(waits ? 'specs.sources.difference.decide' : 'specs.sources.difference.show')}
          <span className="sr-only">: {question}</span>
        </ShellLink>
      )}
    </div>
  )
}
