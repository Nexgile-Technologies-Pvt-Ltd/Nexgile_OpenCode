/**
 * "What is there already?" (docs/cloud/home.md): only the idea, code, documents, or both of these. What a person picks opens
 * the one question that belongs to it. Everybody may give files; a repository and a place of a document system are for those
 * who may connect one, and the others read who that is.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FileText, FolderSync, GitBranch, Lightbulb, Plug } from 'lucide-react'
import type { ConnectedSystem, KnowledgeConnection, SpecProjectListItem, SpecProjectRepository } from '@nexgile/platform-client'
import { canInstallApp } from '../../cloud/agents/agents-model'
import { AttachButton, AttachedFiles } from '../../cloud/agents/ChatFiles'
import { CodePicker } from '../../cloud/agents/CodePicker'
import type { ChatRepository } from '../../cloud/agents/repository-search'
import type { ChatFiles } from '../../cloud/agents/use-chat-files'
import { formatList } from '../../format'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { SystemSignInButton, SystemSignInNotes } from '../../system-sign-in/SystemSignInParts'
import { useSystemSignIn } from '../../system-sign-in/use-system-sign-in'
import { CodeReadList } from '../code/CodeReadState'
import { useCodeReads } from '../code/use-code-reads'
import { isNotTheirs, NotRead, notRead, useChoices } from '../components/choices'
import { SpecsProblemNotice } from '../components/parts'
import { allRepositories } from '../every-page'
import type { SpecsProblem } from '../specs-errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { choosable } from '../knowledge/choose-model'
import { connectSystemPath } from '../knowledge/ConnectedSystems'
import { KNOWLEDGE_ACCEPT } from '../knowledge/model'

export type Already = 'code' | 'documents'

const CHOICES = [
  { value: null, name: 'specs.start.already.idea', does: 'specs.start.already.ideaDoes', Icon: Lightbulb },
  { value: 'code', name: 'specs.start.already.code', does: 'specs.start.already.codeDoes', Icon: GitBranch },
  { value: 'documents', name: 'specs.start.already.documents', does: 'specs.start.already.documentsDoes', Icon: FileText },
] as const

export function AlreadyThere({ value, disabled, hasPlaces, isAlone, onChange }: {
  value: readonly Already[]
  disabled: boolean
  isAlone: boolean
  /** Pages of a document system can be read where they are. */
  hasPlaces: boolean
  onChange(value: readonly Already[]): void
}) {
  const { t } = useTranslation()
  return (
    <fieldset className="spec-already" disabled={disabled}>
      <legend>{t('specs.start.already.title')}</legend>
      <div>
        {CHOICES.map(({ value: one, name, does, Icon }) => {
          const isOn = one === null ? value.length === 0 : value.includes(one)
          const hint = one === 'documents' && !hasPlaces ? 'specs.start.already.filesDoes' : does
          return (
            <button
              key={name} type="button" aria-pressed={isOn} data-already={one ?? 'idea'}
              onClick={() => onChange(one === null ? [] : isOn ? value.filter(other => other !== one) : [...value, one])}
            >
              <Icon aria-hidden="true" className="size-4" />
              <b>{t(name)}</b>
              {isOn && <Check aria-hidden="true" className="spec-checked" />}
              <small>{isAlone ? t(hint, { context: 'noAi' }) : t(hint)}</small>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Whether the person may connect a repository to it (`repositories.manage`); a new project is their own. */
export const mayConnectCode = (project: SpecProjectListItem | null): boolean => project === null || project.myRole === 'owner' || project.myRole === 'admin'

export function CodeThere({ client, project, value, disabled, onChange }: {
  client: SpecsClient
  /** null: a new one. */
  project: SpecProjectListItem | null
  /** undefined: nobody said it yet. */
  value: ChatRepository | null | undefined
  disabled: boolean
  onChange(value: ChatRepository | null): void
}) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const userId = useKnownSession().session?.user.id
  const projectId = project?.id
  const connected = useChoices<SpecProjectRepository>('repositories', useMemo(() => (projectId ? () => allRepositories(client, { orgId: org.orgId, projectId }) : null), [client, org.orgId, projectId]))
  const items = useMemo(() => connected.items ?? [], [connected.items])
  // HLP-4: how much of it is read, so that nobody starts from code that is not there yet
  const codeRead = useCodeReads(project ? { client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key } : null)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const there = useMemo(() => items.map(one => one.gitRepositoryId), [items])
  const names = formatList(items.map(one => one.fullName))
  const without = items.length > 0 ? { name: t('specs.start.code.enough'), does: t('specs.start.code.enoughDoes') } : { name: t('specs.start.code.later'), does: t('specs.start.code.laterDoes') }
  const isRead = !projectId || connected.items !== null
  return (
    <fieldset className="spec-there" disabled={disabled} data-spec-code="">
      {items.length > 0 && (codeRead.reads && codeRead.state.code
        ? <div data-spec-code-there=""><CodeReadList repositories={codeRead.state.code.repositories} reads={codeRead.reads} label={t('specs.codeRead.there')} /></div>
        : <p className="chat-note" data-spec-code-there="">{usesAi ? t('specs.start.code.reads', { count: items.length, names }) : t('specs.start.code.connected', { names })}</p>)}
      {userId && mayConnectCode(project)
        ? <CodePicker orgId={org.orgId} orgSlug={org.slug} userId={userId} value={value ?? null} onChange={onChange} mayConnect={canInstallApp(org)} without={without} leftOut={there} takesOnly={value === undefined && isRead && items.length === 0} />
        : isRead && project && value && !there.includes(value.id)
          ? <p className="chat-note" data-spec-code-not-here="">{t('specs.start.code.notHere', { name: value.fullName, project: project.name })}</p>
          : isRead && items.length === 0 && <p className="chat-note">{t('specs.start.code.ask')}</p>}
      <NotRead choices={connected} />
    </fieldset>
  )
}

export function DocumentsThere({ client, files, lost, disabled, isInProject, hasPlaces, mayConnect, places, onPlace, mayConnectSystems, systemsOn, asked, onAsk, projectId, onSignedIn }: {
  client: SpecsClient
  files: ChatFiles
  /** The names of files that were given here before the page was loaded again. */
  lost: readonly string[]
  disabled: boolean
  isInProject: boolean
  /** The organisation can connect a document system. */
  hasPlaces: boolean
  /** May choose what a connection copies (`useCanConnectPlaces`). */
  mayConnect: boolean
  /** Chosen here just now; their files are copied. */
  places: ReadonlyArray<{ id: string; name: string }>
  onPlace(connectionId: string): void
  /** May say which other systems the agent asks (`useCanConnectSystems`). */
  mayConnectSystems: boolean
  /** The agent of the project asks them already. */
  systemsOn: ReadonlyArray<Pick<ConnectedSystem, 'id' | 'name' | 'signIn'>>
  /** Chosen here just now, by the ids of their connections: they are switched on when the spec begins. */
  asked: readonly string[]
  onAsk(connectionId: string, isAsked: boolean): void
  /** The project the spec goes into; null while it is a new one. */
  projectId: string | null
  /** The person signed in at a system of the project, so those of the project are read again. */
  onSignedIn(): Promise<void>
}) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const [connections, setConnections] = useState<readonly KnowledgeConnection[] | null>(null)
  const [unread, setUnread] = useState<SpecsProblem | null>(null)
  const latest = useRef(0)
  const read = useCallback(async () => {
    if (!mayConnect && !mayConnectSystems) return
    const mine = ++latest.current
    const found = await client.call('specs.knowledgeConnections.list', { params: { orgId } }).catch((error: unknown) => notRead('connections', error))
    if (mine !== latest.current) return
    const isRead = 'connections' in found
    setConnections(isRead ? found.connections.filter(one => one.state !== 'paused') : null)
    setUnread(isRead || isNotTheirs(found) ? null : found)
  }, [client, orgId, mayConnect, mayConnectSystems])
  useEffect(() => {
    void read()
    return () => void latest.current++
  }, [read])
  const signing = useSystemSignIn({ client, orgId, onChanged: async () => void (await Promise.all([read(), onSignedIn()])) })
  const copied = choosable(connections ?? [])
  const systems = (connections ?? []).filter(one => one.kind === 'mcp' && one.state !== 'expired' && (one.signIn || one.tools?.some(tool => tool.on)) && !systemsOn.some(on => on.id === one.id))
  /** Where the person signs in first, so that the agent can look there for them: of the project's, and of those chosen just now. */
  const signIns = [
    ...systemsOn.map(one => ({ id: one.id, name: one.name, mine: one.signIn, projectId })),
    ...systems.filter(one => asked.includes(one.id)).map(one => ({ id: one.id, name: one.name, mine: one.signIn?.mine ?? null, projectId: null })),
  ]
  return (
    <fieldset className="spec-there" disabled={disabled} data-spec-documents="">
      <div className="spec-row">
        <AttachButton files={files} accept={KNOWLEDGE_ACCEPT} label={t('specs.start.documents.add')} />
        <p className="chat-note">{t(isInProject ? 'specs.start.documents.hintProject' : 'specs.start.documents.hint')}</p>
      </div>
      <AttachedFiles files={files} />
      {lost.length > 0 && <p className="text-label-sm wrap-anywhere" role="status" data-spec-files-lost="">{t('specs.start.documents.lost', { count: lost.length, names: formatList(lost) })}</p>}
      {hasPlaces && !mayConnect && <p className="chat-note">{t('specs.start.documents.askPlaces')}</p>}
      <SpecsProblemNotice problem={unread} onRetry={() => void read()} />
      {mayConnect && connections !== null && (
        <div role="group" aria-labelledby={`${id}-places`} className="spec-places">
          <p id={`${id}-places`}>{t('specs.start.documents.places')}</p>
          {copied.map(one => (
            <button key={one.id} type="button" className="chat-tool" onClick={() => onPlace(one.id)} data-spec-place={one.kind}>
              <FolderSync aria-hidden="true" className="size-4" />
              <span {...nameProps(one.name, 60)} />
            </button>
          ))}
          <ShellLink href={`/o/${encodeURIComponent(slug)}/settings/connections`} className="font-medium underline underline-offset-2">
            {t(copied.length === 0 ? 'specs.start.documents.connect' : 'specs.start.documents.connectMore')}
          </ShellLink>
        </div>
      )}
      {mayConnectSystems && connections !== null && (
        <div role="group" aria-labelledby={`${id}-systems`} className="spec-places" data-spec-systems="">
          <p id={`${id}-systems`}>{t('specs.start.systems.title')}</p>
          {systems.map((one) => {
            const isAsked = asked.includes(one.id)
            return (
              <button key={one.id} type="button" className="chat-tool" aria-pressed={isAsked} onClick={() => onAsk(one.id, !isAsked)} data-spec-system={one.id}>
                {isAsked ? <Check aria-hidden="true" className="size-4" /> : <Plug aria-hidden="true" className="size-4" />}
                <span {...nameProps(one.name, 60)} />
              </button>
            )
          })}
          <ShellLink href={connectSystemPath(slug)} className="font-medium underline underline-offset-2">
            {t(systems.length + systemsOn.length === 0 ? 'specs.start.systems.connect' : 'specs.start.documents.connectMore')}
          </ShellLink>
        </div>
      )}
      {systemsOn.length > 0 && <p className="chat-note" data-spec-systems-on="">{t('specs.start.systems.on', { names: formatList(systemsOn.map(one => one.name)) })}</p>}
      {signIns.map(({ id: system, name, mine, projectId: of }) => {
        const said = signing.of(system)
        const signIn = () => signing.signIn(system, of)
        return mine !== null && (mine !== 'done' || said) && (
          <div key={system} className="spec-sign-in" data-spec-system-sign-in={mine}>
            {mine !== 'done' && (
              <div className="spec-row">
                <p className="chat-note">{t(mine === 'ended' ? 'specs.start.systems.signInAgain' : 'specs.start.systems.signIn', { name })}</p>
                <SystemSignInButton mine={mine} name={name} said={said} onSignIn={signIn} onSignOut={() => signing.signOut(system)} />
              </div>
            )}
            <SystemSignInNotes said={said} onStartOver={signIn} />
          </div>
        )
      })}
      {places.length > 0 && (
        <ul className="spec-copying" aria-label={t('specs.start.documents.copying')}>
          {places.map(one => <li key={one.id}><FolderSync aria-hidden="true" className="size-4" /><span {...nameProps(one.name, 60)} /><small>{t('specs.start.documents.isCopied')}</small></li>)}
        </ul>
      )}
    </fieldset>
  )
}
