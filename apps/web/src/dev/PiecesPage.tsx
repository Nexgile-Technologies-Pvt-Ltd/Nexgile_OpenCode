/**
 * `/dev/pieces` (development builds only, UIK-3): the shared pieces of the Specs pages in all their states, in the light
 * and the dark theme beside each other, for reviews and for the browser tests. The rules for each stand in
 * docs/specs/screen-pieces.md. The words here are made up and are not translated.
 */
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { Bot, FileText, History, Link } from 'lucide-react'
import type { CodeRepositoryView } from '@nexgile/platform-client'
import { CodeReadList, type CodeReads } from '../specs/code/CodeReadState'
import { AlertCard } from '../specs/components/AlertCard'
import { CountChip } from '../specs/components/CountChip'
import { EmptyWays } from '../specs/components/EmptyWays'
import { FINDING_KINDS, KindChip } from '../specs/components/KindChip'
import { PageBar } from '../specs/components/PageBar'
import type { PieceAction } from '../specs/components/piece-actions'
import { WordTip, WordTipButton } from '../specs/components/WordTip'
import { useWordTip } from '../specs/components/word-tips'

const LONG_TITLE = 'The basket of a customer who signs in on a second device is not the basket that the page promises, because the older of the two is thrown away before its items are read, and nobody is told that this has happened to them'
const LONG_PATH = 'services/checkout/src/main/java/com/example/shop/checkout/basket/merge/strategies/HigherQuantityWinsBasketMergeStrategyFactoryBean.java says 60 days. This page says 90.'
const PEOPLE = ['Adam Admin', 'Eddie Editor', 'Mia Member', 'Olivia Owner', 'Victor Viewer']
const TIP = {
  question: 'What is a requirement page?',
  answer: 'What one part of the product does, in words everybody understands.',
  makeNew: 'when people would name it by itself.',
  putUnder: 'when it only makes sense there.',
  doNot: 'make one for each screen.',
  example: '/dev/pieces#example',
}

const CODE: CodeRepositoryView = {
  repositoryId: '', fullName: '', place: 'main', state: 'ready', reason: null, step: null, percent: null, error: null, files: 542, total: 542, partly: false, leftOut: null, submodules: [], waits: null, branch: 'main', commit: '3f2a91c0'.repeat(5), readAt: null, triedAt: null, bytes: null, openMs: null,
}
const MINUTES_AGO = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
/** One repository in each state (HLP-4). */
const codeInEachState = () => ([
  { ...CODE, fullName: 'acme/shop-search', state: 'not_indexed', waits: 'question', files: null, total: null, commit: null },
  { ...CODE, fullName: 'acme/shop-web', state: 'indexing', files: 214, commit: null },
  { ...CODE, fullName: 'acme/billing', readAt: MINUTES_AGO(5) },
  {
    ...CODE, fullName: 'acme/ledger-of-the-old-mainframe', files: 50_000, total: 60_000, partly: true, readAt: MINUTES_AGO(65),
    leftOut: { files: 10_217, groups: [{ reason: 'over_limit', label: null, files: 10_000 }, { reason: 'unknown_type', label: '.rexx', files: 214 }, { reason: 'too_large', label: null, files: 3 }], asText: [] },
  },
  { ...CODE, fullName: 'acme/payments', state: 'failed', error: 'auth_failed', files: null, total: null, commit: null, triedAt: MINUTES_AGO(2) },
] satisfies CodeRepositoryView[]).map((repository, index): CodeRepositoryView => ({ ...repository, repositoryId: String(index) }))

function Part({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3" data-pieces-part={name}>
      <h3 className="text-label font-semibold text-secondary">{name}</h3>
      {children}
    </section>
  )
}

function Pieces({ theme }: { theme: 'light' | 'dark' }) {
  const [said, setSaid] = useState<string[]>([])
  const [hasNew, setHasNew] = useState(false)
  const tip = useWordTip('requirement-page')
  const says = (label: string): PieceAction => ({ label, onPress: () => setSaid(before => [...before, label]) })
  const slow = (label: string): PieceAction => ({
    label,
    onPress: () => new Promise<void>(done => setTimeout(() => {
      setSaid(before => [...before, label])
      done()
    }, 3000)),
  })
  const codeReads: CodeReads = {
    mayRead: true,
    asked: new Set(),
    read: repositoryId => new Promise<void>(done => setTimeout(() => {
      setSaid(before => [...before, repositoryId ? 'Try again' : 'Read it now'])
      done()
    }, 3000)),
    problem: () => ({ key: 'specs.project.errors.unexpected' }),
    gitHref: '/dev/pieces#git',
    connectHref: '/dev/pieces#connect',
  }
  const press = (label: string) => ({ id: label, label, onSelect: () => setSaid(before => [...before, label]) })
  const bar = (title: string, people: number) => (
    <PageBar
      isHeading={false}
      title={title}
      state={{ label: 'Waiting for approval', tone: 'wait' }}
      fact="Version 3, changed two days ago"
      people={PEOPLE.slice(0, people).map(name => ({ id: name, name }))}
      actions={[{ ...press('Approve'), primary: true }, { ...press('Ask the agent'), icon: Bot, shortcut: 'Alt+J' }]}
      menu={[
        { id: 'go', label: 'Go to', entries: [{ ...press('Open the history'), icon: History }, { ...press('Copy link'), icon: Link }] },
        { id: 'page', label: 'This page', entries: [{ ...press('Watch it'), checked: true }, { ...press('Delete it'), danger: true, notNow: 'Two pages need it' }] },
      ]}
    />
  )
  return (
    <div data-pieces={theme} className={`flex min-w-0 flex-col gap-8 bg-background p-4 font-sans text-foreground sm:p-6 ${theme === 'dark' ? 'dark' : ''}`}>
      <h2 className="text-title">{theme === 'dark' ? 'Dark' : 'Light'}</h2>
      <Part name="PageBar">
        {bar('Saved baskets', 5)}
        {bar(LONG_TITLE, 2)}
        <div className="w-80 max-w-full">{bar('Saved baskets', 1)}</div>
      </Part>
      <Part name="AlertCard">
        <div className="flex max-w-sm min-w-0 flex-col gap-3">
          <AlertCard kind="warning" title="Code and requirement differ" text="Pull request 214 keeps a basket for 60 days. This page says 90." main={says('Decide')} quiet={says('Not now')} />
          <AlertCard kind="question" title="2 open flags on this page" text="One word cannot be tested, one criterion has no test." main={slow('Go through them with me')} quiet={says('Later')} />
          <AlertCard kind="info" title="The code is read once a day" text="The last time was this morning." main={{ label: 'Open the code', href: '/dev/pieces#code' }} />
          <AlertCard kind="done" title="All questions are answered" text="The page can be agreed now." main={says('Ask for approval')} />
          <AlertCard kind="warning" title={LONG_TITLE} text={LONG_PATH} main={says('Decide which one of the two is right')} quiet={says('Not now, ask me again tomorrow')} />
          {hasNew && ['first', 'second'].map(which => (
            <AlertCard key={which} appeared kind="question" title={`A ${which} question came in`} text="It came while the page was open." main={says(`Answer the ${which}`)} />
          ))}
          <button type="button" className="min-h-11 w-fit rounded-md border border-border px-3 text-label-sm" onClick={() => setHasNew(now => !now)} data-pieces-new="">Two cards come in by themselves</button>
        </div>
      </Part>
      <Part name="KindChip">
        <div className="flex flex-wrap gap-2" data-pieces-kinds="">{FINDING_KINDS.map(kind => <KindChip key={kind} kind={kind} />)}</div>
        <div className="flex flex-wrap gap-2">{FINDING_KINDS.map((kind, index) => <KindChip key={kind} kind={kind} count={index + 1} />)}</div>
        <div className="rounded-lg border border-border bg-raised p-3"><KindChip kind="contradicts" /></div>
      </Part>
      <Part name="CountChip">
        <ul className="flex w-56 flex-col gap-1 text-label" data-pieces-counts="">
          {([[0, '0'], [1, '1'], [99, '99'], [100, '100'], [12_000, '12,000']] as const).map(([count, whole]) => (
            <li key={count} className="flex items-center justify-between gap-2">
              <span>{`Counts ${count}`}</span>
              <span className="flex gap-2">
                <CountChip count={count} words={`${whole} open flags`} tone="waiting" />
                <CountChip count={count} words={`${whole} pages`} />
              </span>
            </li>
          ))}
        </ul>
      </Part>
      <Part name="EmptyWays">
        <EmptyWays icon={FileText} heading="How should it work inside?" sentence="A design says which parts there are and how they talk to each other." main={slow('Draft from a requirement')} others={[says('Read it from the code')]} />
        <EmptyWays icon={FileText} heading="Say what you want to build" sentence="Two sentences are enough. The agent asks for the rest, one question at a time." others={[says('Write it myself'), says('Read it from existing code'), says('Bring documents')]}>
          <label className="flex flex-col gap-1 text-label-sm">
            Your change
            <textarea className="min-h-20 rounded-lg border border-[color:var(--border-control)] bg-background p-3 text-label" />
          </label>
        </EmptyWays>
      </Part>
      <Part name="CodeReadState">
        <div className="max-w-md min-w-0"><CodeReadList repositories={codeInEachState()} reads={codeReads} size="full" /></div>
        <div className="w-72 max-w-full min-w-0 rounded-lg border border-border bg-sunken p-3"><CodeReadList repositories={codeInEachState()} reads={{ ...codeReads, mayRead: false }} label="For a member" /></div>
      </Part>
      <Part name="WordTip">
        <div className="flex w-60 max-w-full min-w-0 flex-col gap-2">
          <p className="flex items-center gap-1 text-label font-medium">
            Requirements
            <WordTipButton tip={tip} question={TIP.question} />
          </p>
          <WordTip tip={tip} words={TIP} />
        </div>
      </Part>
      <p data-pieces-said="" className="min-h-10 text-label-sm text-tertiary">{`Pressed: ${said.join(', ') || 'nothing yet'}`}</p>
    </div>
  )
}

export default function PiecesPage() {
  // The page stands in the light theme, and its dark half has the class itself
  useLayoutEffect(() => {
    const { classList } = document.documentElement
    if (classList.replace('dark', 'light')) return () => { classList.replace('light', 'dark') }
  }, [])
  return (
    <main id="main" className="h-full overflow-y-auto bg-background font-sans text-foreground">
      <h1 className="px-4 pt-6 text-title sm:px-6">Shared pieces</h1>
      <div className="grid min-w-0 lg:grid-cols-2">
        <Pieces theme="light" />
        <Pieces theme="dark" />
      </div>
    </main>
  )
}
