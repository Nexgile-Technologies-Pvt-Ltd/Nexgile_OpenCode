/** "Try the rules" in a project (GRD-5): a talk with an agent that never answers, only says whether it would. Nobody keeps it. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TOPICS_BY_MEANING } from '@nexgile/agent-spec/content-rules'
import { STUDIO_RULE_TRY_LIMITS as L, type StudioRuleTry, type StudioTriedText } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import { FitResult } from '../../content-rules/Fit'
import { afterTried, asksForModel, fitSaid, type Talk, withSaid } from '../../content-rules/fit-words'
import { Card, Refused, SMALL_BUTTON } from '../../content-rules/parts'
import { TEXT_FIELD, tryProblem } from '../../content-rules/try-words'
import type { StudioClient } from '../../home-store'
import { Segments } from '../../judges/parts'
import { studioRulesTryPath } from '../../paths'

/** One message, and what the rules make of it. `tried` is null for a sentence of the agent. `after`: the talk as the agent hears it from then on. */
interface Said { by: 'person' | 'agent'; text: string; tried: StudioTriedText | null; after: Talk }
const BY = ['person', 'agent'] as const

export function TalkToTry({ client, org, projectId, unsaved }: { client: StudioClient; org: { orgId: string; slug: string }; projectId: string; unsaved: StudioRuleTry['unsaved'] | null }) {
  const { t } = useTranslation()
  const id = useId()
  const [talk, setTalk] = useState<readonly Said[]>([])
  const [by, setBy] = useState<(typeof BY)[number]>('person')
  const [text, setText] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [heard, setHeard] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const add = (said: Said) => {
    setTalk((all) => [...all, said])
    setText('')
    // the newest message stands at the end of a list that rolls
    setTimeout(() => { list.current?.scrollTo({ top: list.current.scrollHeight }) })
    field.current?.focus()
  }
  const send = async () => {
    const words = text.trim()
    if (words === '' || isBusy) return field.current?.focus()
    const before = talk.at(-1)?.after ?? []
    setError(null)
    if (by === 'agent') {
      add({ by, text: words, tried: null, after: withSaid(before, { by, text: words }) })
      setHeard(t('studio.contentRules.talk.added'))
      return setBy('person')
    }
    setBusy(true)
    try {
      const { tried } = await client.call('studio.contentRules.try', { params: { orgId: org.orgId }, body: { rules: 'newest', place: 'input', projectId, text: words, ...(before.length > 0 && { before }), ...(unsaved && { unsaved }) } })
      add({ by, text: words, tried, after: tried.fit ? afterTried(before, words, tried.fit) : withSaid(before, { by, text: words }) })
      setHeard(tried.fit ? fitSaid(t, tried.fit) : t('studio.map.content.noRule'))
    } catch (caught) {
      setError(caught)
      field.current?.focus()
    } finally {
      setBusy(false)
    }
  }
  const asksRuntime = talk.some(({ tried }) => tried?.fit && asksForModel(tried.fit))
  // how good the search by meaning is says something only to whoever has an answer of it
  const isByMeaning = talk.some(({ tried }) => tried?.fit?.topics?.by === 'meaning')
  return (
    <Card title={t('studio.contentRules.try.pageTitle')} name="talk-to-try" aside={talk.length > 0 && <SecondaryButton onClick={() => { setTalk([]); setHeard(t('studio.contentRules.talk.emptied')); field.current?.focus() }} className={SMALL_BUTTON} data-try-anew="">{t('studio.contentRules.talk.empty')}</SecondaryButton>}>
      <p className="text-label-sm text-secondary">{t('studio.map.content.tryAbout')}</p>
      <p role="status" className="sr-only" data-try-heard="">{heard}</p>
      {talk.length > 0 && (
        <ol ref={list} role="list" aria-label={t('studio.map.content.talk')} tabIndex={0} className="flex max-h-[32rem] min-w-0 flex-col gap-2.5 overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" data-try-talk={talk.length}>
          {talk.map((said, at) => (
            <li key={at} className="flex min-w-0 flex-col gap-1.5" data-try-said={said.by}>
              <p dir="auto" className={`max-w-[85%] min-w-0 rounded-xl px-3 py-2 text-label whitespace-pre-wrap wrap-anywhere ${said.by === 'person' ? 'self-end bg-accent-tint' : 'self-start border border-border bg-background'}`}><span className="sr-only">{t(`studio.contentRules.talk.by.${said.by}`)}: </span>{said.text}</p>
              {said.tried && <Answer tried={said.tried} />}
            </li>
          ))}
        </ol>
      )}
      <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void send() }}>
        <Segments<(typeof BY)[number]> name="try-by" label={t('studio.contentRules.talk.who')} value={by} options={BY.map((one) => [one, t(`studio.contentRules.talk.by.${one}`)] as const)} onChange={(next) => { setBy(next); field.current?.focus() }} />
        <label htmlFor={`${id}-text`} className="sr-only">{t('studio.contentRules.talk.text')}</label>
        <textarea
          ref={field} id={`${id}-text`} rows={2} dir="auto" enterKeyHint="send" value={text} maxLength={by === 'agent' ? L.beforeChars : L.chars} placeholder={t(by === 'agent' ? 'studio.map.content.asAgent' : 'studio.map.content.asPerson')}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            void send()
          }}
          className={TEXT_FIELD} data-try-message=""
        />
        <Refused error={error} problemOf={tryProblem} stays />
        <PrimaryButton type="submit" disabled={isBusy} className="self-start" data-try-send="">{t(isBusy ? 'studio.contentRules.try.checking' : by === 'agent' ? 'studio.contentRules.talk.add' : 'studio.contentRules.try.check')}</PrimaryButton>
      </form>
      {asksRuntime && (
        <p className="text-label-sm text-secondary" data-try-by-meaning={isByMeaning}>
          {isByMeaning ? t('studio.map.content.byMeaning', { right: formatNumber(TOPICS_BY_MEANING.right), of: formatNumber(TOPICS_BY_MEANING.of) }) : t('studio.map.content.noMeaning')}{' '}
          <ShellLink href={studioRulesTryPath(org.slug, { project: projectId })} className={LINK}>{t('studio.map.content.toRuntime')}</ShellLink>
        </p>
      )}
    </Card>
  )
}

/** Only one of the two lines is long: a greeting has a word, and a mixed text its parts. */
function Answer({ tried }: { tried: StudioTriedText }) {
  const { t } = useTranslation()
  if (!tried.fit) return <p className="text-label-sm text-secondary" data-try-no-rule="">{t(tried.verdict === 'refuse' ? 'studio.contentRules.try.end.refuse' : 'studio.map.content.noRule')}</p>
  const isPlain = tried.fit.agent === 'all' && (tried.fit.topics?.parts.length ?? 0) === 0
  return isPlain ? <FitResult fit={tried.fit} isShort /> : <div className="min-w-0 rounded-xl border border-border bg-sunken px-3.5 py-3"><FitResult fit={tried.fit} hidesBy /></div>
}
