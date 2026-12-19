/**
 * EDT-2: the bars later issues put above the document (`registerSpecDocumentBar`; the review bar of suggestions), those
 * whose `visible` says so, in registration order. A bar that throws while drawing is left out and reported, never a
 * blank page.
 */
import { Component, type ReactNode } from 'react'
import { isShown, useSpecDocumentBars, type SpecDocumentContext } from './registries'
import { reportEditorProblem } from './report'

class BarBoundary extends Component<{ id: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    reportEditorProblem(error, 'bar', this.props.id)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

export function DocumentBars({ ctx }: { ctx: SpecDocumentContext }) {
  const bars = useSpecDocumentBars().filter(bar => isShown(bar, ctx, (error, id) => reportEditorProblem(error, 'bar', id)))
  if (bars.length === 0) return null
  return (
    <>
      {bars.map(bar => {
        const Body = bar.component as (props: { ctx: SpecDocumentContext }) => ReactNode
        return (
          <BarBoundary key={bar.id} id={bar.id}>
            <Body ctx={ctx} />
          </BarBoundary>
        )
      })}
    </>
  )
}
