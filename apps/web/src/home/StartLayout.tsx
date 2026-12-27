/** The page where one begins in a product: one question with its box, and beside it what happens next. */
import type { ReactNode, Ref } from 'react'
import './start-page.css'
import type { HomeProduct } from './suggest-product'

export function StartLayout({ product, title, line, aside, heading, children, below }: {
  product: HomeProduct
  title: string
  line: string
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
          <p className="start-line">{line}</p>
          {children}
        </div>
        <aside className="start-aside">{aside}</aside>
      </div>
      {below}
    </div>
  )
}
