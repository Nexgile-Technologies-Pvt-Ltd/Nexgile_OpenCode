/**
 * "I have sent the lamp back yesterday, please refund me", and no lamp has come back. Whoever decides reads the sentence, what a system says of the same, and where
 * they can look (docs/agents/their-word.md).
 */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

type Claimed = NonNullable<Approval['onlyClaimed']>
type Claim = Claimed['all'][number]

const Quote = ({ text }: { text: string }) => <blockquote className="my-1 border-s-2 border-strong ps-3 break-words"><bdi>{visible(text)}</bdi></blockquote>

export function OnlyTheySay({ claimed: { all, writes }, mayChange, isOpen }: { claimed: Claimed; mayChange: boolean; isOpen: boolean }) {
  const { t } = useTexts()
  return (
    <Notice title={t(all.some(({ says }) => says?.says === 'no') ? 'inbox.far.theySay.otherwise' : 'inbox.far.theySay')}>
      {all.map((one) => <OneClaim key={one.kind} claim={one} isOpen={isOpen} />)}
      {writes.length > 0 && (
        <>
          <p>{t('inbox.far.theySay.writes')}</p>
          {writes.map((one) => <Quote key={one} text={one} />)}
        </>
      )}
      {isOpen && <p>{t(writes.length === 0 ? 'inbox.far.theySay.yes' : mayChange ? 'inbox.far.theySay.yes.agent' : 'inbox.far.theySay.yes.step')}</p>}
    </Notice>
  )
}

function OneClaim({ claim: { kind, sentences, more, isTheirs, says }, isOpen }: { claim: Claim; isOpen: boolean }) {
  const { t } = useTexts()
  return (
    <>
      {sentences.map((one) => <Quote key={one} text={one} />)}
      {more > 0 && <p>{t('inbox.far.promised.more', { count: more })}</p>}
      {isTheirs && <p>{t(sentences.length === 0 ? `inbox.far.theySay.${kind}.hidden` : 'inbox.far.promised.theirs')}</p>}
      <p className="break-words">
        {says === null ? t('inbox.far.theySay.nothing') : t(says.field === null ? `inbox.far.theySay.${says.says}.hidden` : `inbox.far.theySay.${says.says}`)}
        {says !== null && says.field !== null && <> <bdi className="font-medium">{visible(says.field)}: {says.value === null || says.value === '' ? t('inbox.far.theySay.empty') : visible(says.value)}</bdi></>}
      </p>
      {isOpen && <p>{t(`inbox.far.theySay.${kind}.look`)}</p>}
    </>
  )
}
