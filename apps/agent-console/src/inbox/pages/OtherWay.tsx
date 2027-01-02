/**
 * "Please do not call me, I am at work", and this is a call. Whoever decides reads the sentence, what stands against it, and when they can be called
 * (docs/agents/how-to-reach.md). Or "please let a person answer me", and an agent has written this (docs/agents/for-a-person.md).
 */
import { pathToLetters, pathToSaidNo } from '../../requests/ask-paths.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

type Said = NonNullable<Approval['askedOtherwise']>
type Hours = NonNullable<Said['wishes'][number]['hours']>

export function OtherWay({ area, asked: { wishes, more, isTheirs, time, notesNo }, isOpen }: { area: string; asked: Said; isOpen: boolean }) {
  const { t } = useTexts()
  const inWords = ({ from, until, isNot }: Hours): string => t(isNot ? 'inbox.far.reach.hours.not' : 'inbox.far.reach.hours', { from, until: until === '00:00' ? '24:00' : until })
  const forPerson = wishes.some(({ what }) => what === 'person')
  const against = new Set(wishes.flatMap(({ what, hours }) => (what !== 'hours' ? [t(`inbox.far.reach.${what}`)] : hours === null ? [] : [inWords(hours)])))
  return (
    <Notice title={t(forPerson ? 'inbox.far.reach.person.title' : 'inbox.far.reach')}>
      {wishes.map(({ sentence }, at) => <blockquote key={at} className="my-1 border-s-2 border-strong ps-3 break-words"><bdi>{visible(sentence)}</bdi></blockquote>)}
      {more > 0 && <p>{t('inbox.far.promised.more', { count: more })}</p>}
      {isTheirs && <p>{t(wishes.length === 0 ? 'inbox.far.reach.hidden' : 'inbox.far.promised.theirs')}</p>}
      {[...against].map((one) => <p key={one}>{one}</p>)}
      {time !== null && <p>{t('inbox.far.reach.hours.time', { time })}</p>}
      {isOpen && wishes.length > 0 && wishes.every(({ what }) => what === 'hours') && <p>{t('inbox.far.reach.hours.wait')}</p>}
      {wishes.some(({ isForGood }) => isForGood) && (
        <p>{t('inbox.far.reach.forGood')}{notesNo !== 'nobody' && ` ${t('inbox.far.reach.forGood.list')}`}{notesNo === 'you' && <> <Link to={pathToSaidNo(area)} className="font-medium underline underline-offset-2">{t('inbox.far.reach.forGood.to')}</Link></>}</p>
      )}
      {isOpen && <p>{t(forPerson ? 'inbox.far.reach.person.yes' : 'inbox.far.reach.yes')}</p>}
      {forPerson && notesNo === 'you' && <p>{t('inbox.far.reach.person.list')} <Link to={pathToLetters(area)} className="font-medium underline underline-offset-2">{t('inbox.far.reach.person.to')}</Link></p>}
    </Notice>
  )
}
