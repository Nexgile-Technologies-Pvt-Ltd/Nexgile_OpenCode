import DOMPurify from 'dompurify'
import { createElement } from 'react'

declare const html: string
declare const clean: (value: string) => string

export function Unsafe() {
  // ruleid: html-without-sanitiser
  return <div className="preview" dangerouslySetInnerHTML={{ __html: html }} />
}

export function WrongSanitiser() {
  // ruleid: html-without-sanitiser
  return <div dangerouslySetInnerHTML={{ __html: clean(html) }} />
}

export function Element() {
  // ruleid: html-without-sanitiser
  return createElement('div', { dangerouslySetInnerHTML: { __html: html } })
}

export function Safe() {
  // ok: html-without-sanitiser
  return <div className="preview" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />
}

export function SafeSvg() {
  // ok: html-without-sanitiser
  return <span dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html, { USE_PROFILES: { svg: true, svgFilters: true } }) }} />
}

export function SafeElement() {
  // ok: html-without-sanitiser
  return createElement('div', { dangerouslySetInnerHTML: { __html: DOMPurify.sanitize(html) } })
}

export function Text() {
  // ok: html-without-sanitiser
  return <div>{html}</div>
}
