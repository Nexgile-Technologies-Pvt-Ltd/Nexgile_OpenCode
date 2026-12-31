/**
 * "Try the rules", `/o/:orgSlug/studio/content-rules/try` (SAF-2, docs/agents/content-rules.md#try-the-rules): what a text looks like after the rules, before
 * anybody else sees it, and whether each sentence of it has a source (SAF-5). Studio looks at it with the code of the Runtime and keeps nothing of it. Beside it stand the examples that must stay right, and
 * ready rules to begin with. `?rules=`, `?place=` and `?project=` say what is chosen.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { CONTENT_PLACES, type ContentPlace } from '@nexgile/agent-spec/content'
import { exampleOf } from '@nexgile/agent-spec/content-rules'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_RULE_TRY_LIMITS as L, studioRightAllows, type StudioContentRulesPage, type StudioProject, type StudioRuleExampleText, type StudioRuleExamples, type StudioWhichRules } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { type CurrentOrg, useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { PickFile } from '../as-file/PickFile'
import { Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { STUDIO_PAGE } from '../layout'
import { studioContentRulesPath, studioRulesTryPath } from '../paths'
import { useKept, useKeptFresh } from '../tests/use-kept'
import { triedLines } from '../sentences/words'
import { studioProblem } from '../studio-errors'
import { keepUnsent, unsentOf, useUnsentText } from '../unsent'
import { AskRuntime } from './AskRuntime'
import { BeginWith } from './BeginWith'
import { ExamplesCard } from './Examples'
import { FitCard, TalkCard } from './Fit'
import { afterTried, fitSaid, isTalk, type Talk } from './fit-words'
import { triedWords } from './judged-words'
import { Card, Choice, Refused } from './parts'
import { ReadCard, readProblem, SentencesCard, withFile } from './Sentences'
import { FoundCard, ReadsCard } from './TriedText'
import { asksForRuntime, endWords, foundLines, TEXT_FIELD, tryProblem, versionWords, whichOf } from './try-words'
import { useExampleRuns } from './use-examples'
import { useFile } from './use-file'
import { useRules } from './use-rules'
import { type Asked, isSameQuestion, useTry } from './use-try'

/** So many older versions can be chosen here. The page about the rules leads to the others. */
const OLDER = 20

export interface TryViewProps {
  client: StudioClient
  org: Pick<CurrentOrg, 'orgId' | 'slug' | 'role' | 'studioApprover' | 'auditor'>
  page: StudioContentRulesPage
  /** The versions before the newest. */
  older: readonly number[]
  projects: readonly StudioProject[]
  examples: { list: StudioRuleExamples | null; error: unknown; again(): void }
  /** What the address says. */
  chosen: { rules: string | null; place: string | null; project: string | null }
  onChoose(change: Partial<Record<'rules' | 'place' | 'project', string | null>>): void
  take(page: StudioContentRulesPage): void
  again(): void
}

/** Another word for each change of the version. */
const revisionOf = ({ draft, newest }: StudioContentRulesPage, which: StudioWhichRules): string =>
  which === 'draft' ? `${draft?.version.id} ${draft?.version.revision}` : which === 'newest' ? `${newest?.version.number ?? 0}` : `${which}`

export function TryRulesView({ client, org, page, older, projects, examples, chosen, onChoose, take, again }: TryViewProps) {
  const { t } = useTranslation()
  const { orgId, slug } = org
  const id = useId()
  const [text, setText] = useUnsentText(`rules.try.${orgId}`)
  const field = useRef<HTMLTextAreaElement>(null)
  const [isTouched, setTouched] = useState(false)
  /** The text that a file or an example took the place of. */
  const [before, setBefore] = useState<{ text: string; after: string } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const trying = useTry(client, orgId)
  const { answered, busy } = trying
  const [read, setRead] = useUnsentText(`rules.try.read.${orgId}`)
  const talkPlace = `rules.try.before.${orgId}`
  const [talk, setTalk] = useState<Talk>(() => unsentOf(talkPlace, isTalk) ?? [])
  const changeTalk = (next: Talk) => { keepUnsent(talkPlace, next.length === 0 ? null : next); setTalk(next) }
  const readField = useRef<HTMLTextAreaElement>(null)

  const rules = whichOf(chosen.rules, page)
  const place: ContentPlace = CONTENT_PLACES.find((one) => one === chosen.place) ?? 'input'
  const project = projects.find((one) => one.id === chosen.project) ?? null
  const now: Asked = { rules, place, projectId: project?.id ?? null, revision: revisionOf(page, rules), text, read, before: place === 'input' ? talk : [] }
  const latest = useRef(now)
  latest.current = now

  const textProblem = text.trim() === '' ? t('studio.contentRules.try.text.missing') : text.length > L.chars ? t('studio.contentRules.try.text.long', { max: formatNumber(L.chars) }) : null
  const tooLong = readProblem(t, read)
  const isWrong = (): boolean => {
    setTouched(true)
    if (textProblem === null && tooLong === null) return false
    ;(textProblem === null ? readField : field).current?.focus()
    return true
  }
  const check = async () => {
    if (isWrong()) return
    setSaid(null)
    const next = await trying.ask(latest.current)
    if (next) setSaid(resultWords(next.answer.tried, next.asked.place))
  }
  const sentencesWords = ({ sentences }: Parameters<typeof foundLines>[1]): string[] =>
    !sentences ? [] : sentences.claims === 0 ? triedLines(t, sentences) : [t('studio.sentences.done', { held: formatNumber(sentences.held), claims: formatNumber(sentences.claims) }), ...triedLines(t, sentences)]
  const resultWords = (tried: Parameters<typeof foundLines>[1], at: ContentPlace): string => {
    const count = foundLines(t, tried, at).length + tried.more
    return [t('studio.contentRules.try.done', { count, number: formatNumber(count) }), ...endWords(t, tried, at).map((line) => line.text), ...(tried.judged ? [triedWords(t, tried.judged)] : []), ...(tried.fit ? [fitSaid(t, tried.fit)] : []), ...sentencesWords(tried)].join(' ')
  }

  const file = useFile(client, orgId, ({ name, text: taken }) => {
    if (text.trim() !== '' && text !== taken) setBefore({ text, after: taken })
    setText(taken)
    setTouched(false)
    setSaid(t('studio.contentRules.try.file.taken', { name }))
  })

  const [full, setFull] = useState<string | null>(null)
  const readFile = useFile(client, orgId, (taken) => {
    const next = withFile(t, read, taken)
    const fits = next.length <= L.readChars
    setFull(fits ? null : taken.name)
    if (!fits) return
    setRead(next)
    setSaid(t('studio.contentRules.try.read.taken', { name: taken.name }))
  }, { withPages: true })

  const list = examples.list?.examples ?? null
  const runs = useExampleRuns(client, orgId, list === null || list.length === 0 ? null : rules, `${revisionOf(page, rules)} ${(list ?? []).map((one) => `${one.id}${one.revision}`).join()}`)
  /** An example holds for every project, so what becomes of it is asked without the rules of one. */
  const keep = async (): Promise<StudioRuleExampleText | null> => {
    if (isWrong()) return null
    const asked: Asked = { ...latest.current, projectId: null, before: [] }
    const base: StudioRuleExampleText = { place: asked.place, text: asked.text, then: 'pass', waits: false, hidden: [], note: '' }
    // too long for one: the form says so, and the person takes the part that counts
    if (asked.text.length > L.exampleChars) return base
    const known = answered && !answered.in && isSameQuestion(answered.asked, asked) ? answered : await trying.ask(asked)
    return known && (exampleOf(asked, known.answer.tried as Parameters<typeof exampleOf>[1]) ?? base)
  }

  const isOld = answered !== null && !isSameQuestion(answered.asked, now)
  const numbers = [...new Set([...older, ...(typeof rules === 'number' ? [rules] : [])])].toSorted((a, b) => b - a)
  const versions: StudioWhichRules[] = [...(page.draft ? ['draft' as const] : []), 'newest', ...numbers]
  const lacks = project === null ? 'project' : memberAllows(org, 'studio.package.edit') && studioRightAllows(project, 'studio.package.edit') ? null : 'right'
  const asksWhere = answered && !isOld ? asksForRuntime(answered.answer.tried) : null
  const askRuntime = asksWhere && (
    <AskRuntime client={client} orgId={orgId} orgSlug={slug} lacks={lacks} isBusy={busy !== null} isAsking={busy === 'there'} onStop={trying.stop}
      onAsk={async (where) => {
        setSaid(null)
        const next = await trying.ask(latest.current, where)
        if (next) setSaid(resultWords(next.answer.tried, next.asked.place))
      }}
    />
  )
  return (
    <>
      <p role="status" className="sr-only" data-rules-tried-said="">{said}</p>
      <form
        id={id} noValidate className="flex min-w-0 flex-wrap items-end gap-2.5"
        onSubmit={(event) => { event.preventDefault(); void check() }}
      >
        <Choice isLong name="try-rules" label={t('studio.contentRules.try.rules')} value={String(rules)} options={versions.map((one) => [String(one), versionWords(t, one, page)] as const)} onChange={(value) => onChoose({ rules: value })} className="w-full sm:w-56" />
        <Choice name="try-place" label={t('studio.contentRules.try.place')} value={place} options={CONTENT_PLACES.map((one) => [one, t(`studio.contentRules.try.at.${one}`)] as const)} onChange={(value) => onChoose({ place: value })} className="w-full sm:w-60" />
        <Choice isLong name="try-project" label={t('studio.contentRules.try.project')} value={project?.id ?? 'none'} options={[['none', t('studio.contentRules.try.noProject')], ...projects.map((one) => [one.id, t('studio.contentRules.try.projectName', { name: written(one.title) })] as const)]} onChange={(value) => onChoose({ project: value === 'none' ? null : value })} className="w-full sm:w-60" />
        <PrimaryButton type="submit" disabled={busy !== null} className={`${HEADER_ACTION} min-h-9 max-sm:w-full max-md:min-h-11`} data-rules-check="">{t(busy === 'here' ? 'studio.contentRules.try.checking' : 'studio.contentRules.try.check')}</PrimaryButton>
      </form>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,30rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('studio.contentRules.try.text.title')} name="text">
            <textarea
              ref={field} form={id} rows={6} dir="auto" value={text} aria-label={t('studio.contentRules.try.text.title')} aria-invalid={isTouched && textProblem ? true : undefined} aria-describedby={isTouched && textProblem ? `${id}-problem` : undefined}
              onChange={(event) => { setText(event.target.value); setTouched(false) }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
                event.preventDefault()
                if (busy === null) void check()
              }}
              className={`${TEXT_FIELD} min-h-32`} data-rules-try-text=""
            />
            {isTouched && textProblem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{textProblem}</p>}
            {before && text === before.after && (
              <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm"><span>{t('studio.contentRules.try.text.replaced')}</span>
                <SecondaryButton onClick={() => { setText(before.text); setBefore(null); field.current?.focus() }} className="h-8 text-label-sm max-md:h-11" data-rules-text-back="">{t('studio.contentRules.try.text.back')}</SecondaryButton>
              </p>
            )}
            <PickFile hint={t('studio.contentRules.try.file.hint', { max: formatBytes(L.fileBytes) })} disabled={file.reading !== null} onFiles={([one]) => { if (one) void file.take(one) }}>{t('studio.contentRules.try.file.choose')}</PickFile>
            <p role="status" className="text-label-sm text-secondary wrap-anywhere empty:sr-only" data-rules-file={file.reading ?? undefined}>{file.reading !== null && t('studio.contentRules.try.file.reading', { name: file.reading })}</p>
            <Refused error={file.error} problemOf={tryProblem} />
          </Card>
          {/* only the rules about topics and sense ask what was said before */}
          {place === 'input' && (talk.length > 0 || answered?.answer.tried.fit) && <TalkCard talk={talk} onChange={changeTalk} onSay={setSaid} />}
          <ReadCard field={readField} form={id} read={read} problem={tooLong} file={readFile} full={full} onChange={(next) => { setRead(next); setFull(null) }} onCheck={() => { if (busy === null) void check() }} />
          {trying.error !== null && (
            <div className="flex min-w-0 flex-col items-start gap-2" data-rules-try-refused="">
              <Refused error={trying.error} problemOf={tryProblem} stays />
              <SecondaryButton onClick={() => void check()} disabled={busy !== null} data-rules-try-again="">{t('common.retry')}</SecondaryButton>
            </div>
          )}
          <ReadsCard of={answered} place={place} isOld={isOld} />
          <SentencesCard of={answered} isOld={isOld}>{asksWhere === 'sentences' && askRuntime}</SentencesCard>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {answered && (
            <FitCard
              of={answered} isOld={isOld}
              onGoOn={() => {
                changeTalk(afterTried(talk, text, answered.answer.tried.fit!))
                setText('')
                setTouched(false)
                setSaid(t('studio.contentRules.talk.wentOn'))
                field.current?.focus()
              }}
            >
              {asksWhere === 'fit' && askRuntime}
            </FitCard>
          )}
          <FoundCard of={answered} place={place}>{asksWhere === 'found' && askRuntime}</FoundCard>
          {examples.error !== null && <Problem error={examples.error} onRetry={examples.again} />}
          {(examples.list || examples.error === null) && (
            <ExamplesCard
              client={client} orgId={orgId} list={examples.list} runs={runs} isBusy={busy !== null} onChanged={examples.again} onKeep={keep} onSay={setSaid}
              onTry={(example) => {
                if (text.trim() !== '' && text !== example.text) setBefore({ text, after: example.text })
                setText(example.text)
                onChoose({ place: example.place, project: null })
                void trying.ask({ rules, place: example.place, projectId: null, revision: revisionOf(page, rules), text: example.text, read, before: [] }).then((next) => { if (next) setSaid(resultWords(next.answer.tried, next.asked.place)) })
              }}
            />
          )}
          <BeginWith client={client} orgId={orgId} page={page} onRefused={again} onDone={(next, words) => { take(next); setSaid(words); onChoose({ rules: null }); examples.again() }} />
        </div>
      </div>
    </>
  )
}

function TryRules({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  useShellTitle('studio.contentRules.try.pageTitle')
  const query = new URLSearchParams(useShellSearch())
  const chosen = { rules: query.get('rules'), place: query.get('place'), project: query.get('project') }
  const { page, error, again, take } = useRules(client, orgId)
  const newest = page?.newest?.version.number ?? null
  const readOlder = useCallback((signal: AbortSignal) => (newest === null || newest === 1 ? Promise.resolve([]) : client.call('studio.contentRules.versions', { params: { orgId }, query: { before: newest, limit: OLDER } }, { signal }).then(({ versions }) => versions.map(({ number }) => number))), [client, orgId, newest])
  const older = useKept(readOlder)
  const readProjects = useCallback((signal: AbortSignal) => client.call('studio.projects.list', { params: { orgId } }, { signal }), [client, orgId])
  const projects = useKept(readProjects)
  const readExamples = useCallback((signal: AbortSignal) => client.call('studio.contentRules.examples', { params: { orgId } }, { signal }), [client, orgId])
  const examples = useKeptFresh(readExamples)
  const switchedOff = error !== null && studioProblem(error).switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(orgId)
  }, [switchedOff, orgId])
  if (switchedOff) return <FeatureDisabledPage flag="studio.gaps.saf" />
  return (
    <div className={STUDIO_PAGE} data-try-rules="" data-ready={page && examples.value ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioContentRulesPath(slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.contentRules.pageTitle')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.contentRules.try.pageTitle')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.contentRules.try.intro')}</p>
        </div>
      </header>
      {error !== null && <Problem error={error} onRetry={again} />}
      {projects.error !== null && <Problem error={projects.error} onRetry={projects.again} reading={projects.reading} />}
      {!page && error === null && <LoadingRows label={t('studio.contentRules.reading')} />}
      {page && (
        <TryRulesView
          client={client} org={org} page={page} older={older.value ?? []} projects={projects.value?.projects ?? []} examples={{ list: examples.value, error: examples.error, again: examples.again }} chosen={chosen} take={take} again={again}
          onChoose={(change) => navigateShell(studioRulesTryPath(slug, { ...chosen, ...change }), { replace: true })}
        />
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function TryRulesPage({ client = platform }: { client?: StudioClient }) {
  return <TryRules key={useCurrentOrg().orgId} client={client} />
}
