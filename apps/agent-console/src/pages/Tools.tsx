/** `areas/<area>/tools`: the tools and prompts of servers, and the skills of agents of other platforms, that are not the approved ones any more. `tools/<package>/<kind>/<entry>`: one of them, the old and the new text side by side (docs/agents/mcp.md, other-agents.md). */
import { changedWords } from '@nexgile/agent-spec/words'
import { useEffect, useState } from 'react'
import { ApiError, type Answer } from '../api/client.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { ownerName, visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { momentIn } from '../ui/time.ts'
import { useHeard } from '../ui/Voice.tsx'
import type { ConsolePageProps } from './index.ts'

type Change = Answer<'tools.get_change'>
type ToolText = NonNullable<Change['after']>
const FIELDS = ['title', 'description', 'input', 'output', 'hints'] as const satisfies ReadonlyArray<keyof ToolText>
/** A prompt has the same fields with other names: what it takes are its values, and what it gives is its text, which matters most. Of a skill, `output` is the agent. */
const FIELDS_OF = { tool: FIELDS, prompt: ['output', 'title', 'description', 'input'], skill: ['title', 'description', 'input', 'output'] } as const
/** Each sentence about a tool. There is one about a prompt and one about a skill of an agent of another platform beside it. */
type OfTool = 'tools.changedAgain' | 'tools.confirm' | 'tools.confirm.more' | 'tools.fromOutside' | 'tools.nothingMore' | 'tools.notThere' | 'tools.onlyOwner' | 'tools.unsure' | `tools.what.${Change['what']}.more` | 'tools.field.input' | 'tools.field.output'
type About = Pick<Change, 'thing'>
type Same = 'tools.fromOutside' | 'tools.notThere'
const sentence = <Key extends OfTool>(key: Key, { thing }: About): Key | `${Key}.skill` | (Key extends Same ? never : `${Key}.prompt`) =>
  (thing !== 'prompt' && thing !== 'skill') || (thing === 'prompt' && (key === 'tools.fromOutside' || key === 'tools.notThere')) ? key : (`${key}.${thing}` as `${Key}.skill`)
const fieldName = (field: (typeof FIELDS)[number], about: About) => (field === 'input' || field === 'output' ? sentence(`tools.field.${field}`, about) : (`tools.field.${field}` as const))

/** `“South” and “Old south”`: the choices behind which the other tool stands. */
const choiceWords = ({ account, keys }: NonNullable<Change['choice']>, language: string): string => new Intl.ListFormat(language).format((keys.length === 0 ? [account] : keys.map(({ key, title }) => title ?? key)).map((one) => visible(one)))

export function Tools({ area, rest }: ConsolePageProps) {
  const [name, kind, entry] = rest
  return name !== undefined && (kind === 'read' || kind === 'action') && entry !== undefined ? <OneTool key={rest.join('/')} area={area.id} name={name} kind={kind} entry={entry} /> : <ToolList area={area.id} />
}

function ToolList({ area }: { area: string }) {
  const { t, language } = useTexts()
  const known = useAnswer('tools.list_changes', { params: { area } })
  return (
    <Page title={t('tools.title')} known={known}>
      {known.data?.changes.length === 0 ? (
        <Notice>{t('tools.none')}</Notice>
      ) : (
        <ul className="max-w-3xl divide-y divide-subtle rounded-lg border bg-paper">
          {known.data?.changes.map(({ package: name, entry: { kind, id }, what, connection, thing, tool, owner, seenAt, choice }) => (
            <li key={`${name}/${kind}/${id}/${choice?.account ?? ''}`} className="px-4 py-3">
              <Link to={`${areaPath(area, 'tools', name, kind, id)}${choice ? `?account=${encodeURIComponent(choice.account)}` : ''}`} className="font-medium break-words underline-offset-2 hover:underline">
                {t(`tools.entry.${kind}`, { id, package: name })}
              </Link>
              <p className="text-label break-words">
                {t(`tools.what.${what}`)} · {thing === 'tool' ? tool : t(`tools.${thing}`, { name: visible(tool) })} · {connection}
                {choice && ` · ${t('tools.choice', { choices: choiceWords(choice, language) })}`}
              </p>
              <p className="text-label break-words text-secondary">
                {t('tools.owner', { owner: ownerName(owner) })} · {t('tools.since', { at: momentIn(language, Date.parse(seenAt)) })}
              </p>
            </li>
          ))}
        </ul>
      )}
      {known.data?.more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
    </Page>
  )
}

function OneTool({ area, name, kind, entry }: { area: string; name: string; kind: 'read' | 'action'; entry: string }) {
  const { t, language } = useTexts()
  const params = { area, package: name, kind, entry }
  const { address } = useConsole()
  // of several connections behind one name, the one whose tool is another now
  const account = address.query().get('account') ?? undefined
  const known = useAnswer('tools.get_change', { params, query: { account } })
  const latest = known.data
  // the text under the eyes of a person never changes by itself: they would confirm one that they have not read
  const [read, setRead] = useState<Change>()
  useEffect(() => setRead((first) => first ?? latest), [latest])
  const change = latest && (read ?? latest)
  const isNewer = latest !== undefined && change?.digest !== latest.digest
  const isRight = known.error?.code === 'not_found'
  const nothingMore = t(sentence('tools.nothingMore', { thing: read?.thing ?? 'tool' }))
  // the button and everything else go away with it
  useHeard(() => (isRight ? nothingMore : latest ? '' : null))
  return (
    <Page title={t(`tools.entry.${kind}`, { id: entry, package: name })} known={isRight ? undefined : known}>
      {isRight && <Notice kind="good">{nothingMore}</Notice>}
      {change && (
        <>
          {isNewer && (
            <div role="alert" className="mb-4 max-w-prose">
              <Notice kind="bad" title={t(sentence('tools.changedAgain', change))}>
                <Button className="mt-2" onClick={() => setRead(latest)}>
                  {t('tools.showNew')}
                </Button>
              </Notice>
            </div>
          )}
          <p className="max-w-prose break-words">{t(sentence(`tools.what.${change.what}.more`, change), { connection: change.connection, tool: visible(change.tool) })}</p>
          {change.choice && <p className="mt-2 max-w-prose break-words">{t('tools.choice.more', { choices: choiceWords(change.choice, language) })}</p>}
          {change.after && <Texts change={change} after={change.after} />}
          {change.after && change.digest !== null && !isNewer && <Confirm key={change.digest} change={change} digest={change.digest} params={params} at={known.at} refresh={known.refresh} />}
        </>
      )}
      <p className="mt-6">
        <Link to={areaPath(area, 'tools')} className="underline underline-offset-2">
          {t('tools.toList')}
        </Link>
      </p>
    </Page>
  )
}

function Texts({ change: { connection, before, thing }, after }: { change: Change; after: ToolText }) {
  const { t } = useTexts()
  // of a kind that only a newer Runtime knows, every text stands there: somebody confirms what they read here
  const fields = Object.hasOwn(FIELDS_OF, thing) ? FIELDS_OF[thing] : FIELDS
  const other = fields.filter((field) => before === null || before[field] !== after[field])
  const same = fields.filter((field) => !other.includes(field))
  return (
    <div className="mt-4 max-w-5xl">
      <p className="mb-4 max-w-prose text-label text-secondary">{t(sentence('tools.fromOutside', { thing }), { connection })}</p>
      {before === null && <p className="mb-4 max-w-prose">{t('tools.unknownBefore')}</p>}
      {other.map((field) => (
        <section key={field} aria-labelledby={`field-${field}`} className="mb-4">
          <h2 id={`field-${field}`} className="mb-2 text-label-lg font-semibold">
            {t(fieldName(field, { thing }))}
          </h2>
          <SideBySide before={before === null ? undefined : before[field]} after={after[field]} nothing={t(sentence('tools.notThere', { thing }))} />
        </section>
      ))}
      {same.length > 0 && <p className="text-label text-secondary">{t('tools.same', { fields: same.map((field) => t(fieldName(field, { thing }))).join(', ') })}</p>}
    </div>
  )
}

/** `before` undefined: nobody knows it. Null: the server gave nothing. */
function SideBySide({ before, after, nothing }: { before: string | null | undefined; after: string | null; nothing: string }) {
  const { t } = useTexts()
  const pieces = typeof before === 'string' && after !== null ? changedWords(visible(before), visible(after)) : null
  const side = (title: 'tools.before' | 'tools.after', text: string | null, change: 'removed' | 'added') => (
    <figure className="min-w-0 rounded-lg border bg-paper">
      <figcaption className="border-b border-subtle px-3 py-1 text-label text-secondary">{t(title)}</figcaption>
      {text === null ? (
        <p className="px-3 py-2 text-secondary">{nothing}</p>
      ) : (
        <pre dir="auto" tabIndex={0} aria-label={t(title)} role="region" className="max-h-96 overflow-auto px-3 py-2 font-mono text-mono-ui break-words whitespace-pre-wrap">
          {pieces
            ? pieces.filter(({ kind }) => kind === 'same' || kind === change).map(({ kind, text: words }, at) => (kind === 'same' ? words : kind === 'removed' ? <del key={at} className="bg-destructive-tint">{words}</del> : <ins key={at} className="bg-success-tint font-semibold">{words}</ins>))
            : visible(text)}
        </pre>
      )}
    </figure>
  )
  return (
    <div className={`grid gap-3 ${before === undefined ? '' : 'md:grid-cols-2'}`}>
      {before !== undefined && side('tools.before', before, 'removed')}
      {side('tools.after', after, 'added')}
    </div>
  )
}

/** `at`: when `change` came. A tool that is right again has none, so this goes away with it. */
function Confirm({ change, digest, params, at, refresh }: { change: Change; digest: string; params: { area: string; package: string; kind: 'read' | 'action'; entry: string }; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client, answers } = useConsole()
  const [state, setState] = useState<'asked' | 'sends' | Lost | ApiError>('asked')
  if (!change.mayConfirm) return <p className="mt-4">{t(sentence('tools.onlyOwner', change), { owner: ownerName(change.owner) })}</p>
  const confirm = async (): Promise<void> => {
    setState('sends')
    try {
      await client('tools.confirm_change', { params, body: { digest, account: change.choice?.account } })
      setState('asked')
    } catch (error) {
      setState(failureOf(error))
    }
    // the answer says what holds: the tool is right now, or there is a newer text
    await Promise.all([refresh(), answers.ask('tools.list_changes', { params: { area: params.area } })])
  }
  return (
    <div className="mt-6 max-w-prose">
      <p className="mb-3 break-words">{t(sentence('tools.confirm.more', change), { entry: change.entry.id })}</p>
      <Button look="main" disabled={state === 'sends'} onClick={() => void confirm()}>
        {t(sentence('tools.confirm', change))}
      </Button>
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && <NoAnswer text={sentence('tools.unsure', change)} at={at} lost={state} />}
        {state instanceof ApiError && <ErrorWords error={state} />}
      </div>
    </div>
  )
}
