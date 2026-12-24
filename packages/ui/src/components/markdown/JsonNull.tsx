import * as React from 'react'
import JsonView from '@uiw/react-json-view'

/** What a JSON tree writes for `null`. */
export function drawJsonNull(props: React.HTMLAttributes<HTMLElement>, result: { type: 'type' | 'value' }): React.ReactNode {
  if (result.type !== 'value') return null
  return <span className={props.className} style={{ color: 'var(--w-rjv-type-null-color)' }}>null</span>
}

/**
 * Inside a `JsonView`: the viewer writes `null` only as a type label, so with the labels off a field that is null
 * looked as if its value were missing.
 */
export function JsonNull() {
  return <JsonView.Null render={drawJsonNull} />
}
