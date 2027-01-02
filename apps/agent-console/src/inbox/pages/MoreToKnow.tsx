/** What stands under "more" on the card of an approval in a conversation: why somebody is asked, the files, what was read before and what has changed. */
import type { TalkPlace } from '../../chat/pages/Card.tsx'
import type { Times } from '../../runs/times.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { FILES_BEHIND } from '../files-behind.ts'
import { titleOfFiles } from '../file-words.ts'
import type { Approval } from '../words.ts'
import { Changes } from './Changes.tsx'
import type { FilesBehindProps } from './FilesBehind.tsx'
import { NowOfAll, type useNowOf } from './Now.tsx'
import { PageOfPaper } from './PageOfPaper.tsx'
import { Section } from './parts.tsx'
import { AllSeen, WhyAsked } from './Reasons.tsx'

export interface MoreToKnowProps {
  place: TalkPlace
  view: Approval
  /** What the business systems say of it now. */
  there: ReturnType<typeof useNowOf>
  times: Times
}

export function MoreToKnow({ place, view, there, times }: MoreToKnowProps) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      <WhyAsked view={view} />
      {view.files.length > 0 && (
        <Section title={titleOfFiles(texts, view.files)}>
          <PageOfPaper view={view} />
          <OpenPage<FilesBehindProps> page={FILES_BEHIND} area={place.area.id} files={view.files} agents={view.names.agents} {...(place.area.features?.includes('files') && { action: view })} />
        </Section>
      )}
      <Section title={t('inbox.data')}>
        {view.seen.length === 0 ? (
          <p className="text-secondary">{t('inbox.data.none')}</p>
        ) : (
          <>
            <NowOfAll now={there} times={times} />
            <AllSeen view={view} times={times} now={there.data} />
          </>
        )}
      </Section>
      <Changes view={view} times={times} />
    </>
  )
}
