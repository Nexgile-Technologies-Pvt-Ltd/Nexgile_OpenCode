/**
 * SHL-6: a page of Specs that fell over, or whose code did not arrive (no network, or a release took its file away), says so in its own
 * place: the project's menu and the agent stay, and the next page that somebody opens is tried anew, as this one is when the network is
 * back. Without it the shell shows the same words in the place of all of Specs, and only a reload leads on.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { isLoadFailure } from '@nexgile/ui/lazy-part'
import { webCrashReporter } from '../../host/shell-host'
import { CrashFallback, NotLoaded } from '../../shell/CrashFallback'
import { tryFailedPagesAgain } from './lazy-page'

interface Props {
  /** The page; another one is tried again. */
  address: string
  onFailed(address: string): void
  children: ReactNode
}
interface State {
  address: string
  problem: 'broken' | 'notLoaded' | null
  error?: unknown
}

export class PageCatch extends Component<Props, State> {
  override state: State = { address: this.props.address, problem: null }

  static getDerivedStateFromProps({ address }: Props, state: State): State | null {
    return state.address === address ? null : { address, problem: null }
  }

  static getDerivedStateFromError(error: unknown): Pick<State, 'problem' | 'error'> {
    return { problem: isLoadFailure(error) ? 'notLoaded' : 'broken', error }
  }

  private readonly again = () => {
    if (this.state.problem === 'notLoaded') this.setState({ problem: null })
  }

  override componentDidMount(): void {
    window.addEventListener('online', this.again)
  }

  override componentWillUnmount(): void {
    window.removeEventListener('online', this.again)
  }

  override componentDidCatch(error: unknown, { componentStack }: ErrorInfo): void {
    webCrashReporter.captureException(error, { tags: { area: 'specs' }, extra: { componentStack: componentStack ?? '' } })
    tryFailedPagesAgain()
    this.props.onFailed(this.props.address)
  }

  override render(): ReactNode {
    const { problem } = this.state
    return problem === null ? this.props.children : <div className="grid min-h-80 place-items-center py-12" data-page-problem={problem}>{problem === 'notLoaded' ? <NotLoaded /> : <CrashFallback error={this.state.error} />}</div>
  }
}
