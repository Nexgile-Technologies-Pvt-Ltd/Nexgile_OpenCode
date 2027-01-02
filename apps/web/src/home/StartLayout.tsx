/** The page where one begins in a product: one question with its box, and beside it what happens next. */
import type { ReactNode, Ref } from 'react'
import './start-page.css'
import type { HomeProduct } from './suggest-product'

export function StartLayout({ product, title, line, isLineOnTheWay = false, aside, heading, children, below }: {
  product: HomeProduct
  title: string
  line: string
  /** The line may still change, and take more or less room than now. */
  isLineOnTheWay?: boolean
  /** On the product's tint; below the box in a narrow window. */
  aside: ReactNode
  heading: Ref<HTMLHeadingElement>
  children: ReactNode
  below?: ReactNode
}) {
  return (
    <div className="start" data-area={product} data-start-page={product}>
      <div className="start-top">
        <div className="start-main">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <p className="start-line" data-answer-waits={isLineOnTheWay ? '' : undefined}>{line}</p>
          {children}
        </div>
        <aside className="start-aside">{aside}</aside>
      </div>
      {below}
    </div>
  )
}
