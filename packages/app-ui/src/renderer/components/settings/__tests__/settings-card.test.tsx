/**
 * SettingsCard puts a hairline between its rows. A row that appears or goes away (Settings > App's
 * update channel, once it has loaded) keeps the rows under it mounted: each row's wrapper is keyed
 * by the row's own place among the children, not by its index among the rows shown.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { SettingsCard } from '../SettingsCard'

function Row({ name }: { name: string }) {
  return <div>{name}</div>
}

/** The rows' wrapper keys and what each wraps, from the card's rendered element */
function rows(card: React.ReactElement): Array<{ key: React.Key | null; name: string }> {
  const element = SettingsCard(card.props as React.ComponentProps<typeof SettingsCard>) as React.ReactElement<{ children: React.ReactNode }>
  const wrappers = element.props.children as Array<React.ReactElement<{ children: React.ReactNode[] }>>
  return wrappers.map(wrapper => {
    const row = wrapper.props.children.find(child => React.isValidElement(child) && child.type === Row) as React.ReactElement<{ name: string }>
    return { key: wrapper.key, name: row.props.name }
  })
}

function card(showChannel: boolean) {
  return (
    <SettingsCard>
      <Row name="version" />
      {showChannel && <Row name="channel" />}
      <Row name="install guide" />
      <Row name="licences" />
    </SettingsCard>
  )
}

describe('SettingsCard', () => {
  test('a row that appears above keeps the wrapper key of every row under it', () => {
    const before = rows(card(false))
    const after = rows(card(true))
    expect(before.map(row => row.name)).toEqual(['version', 'install guide', 'licences'])
    expect(after.map(row => row.name)).toEqual(['version', 'channel', 'install guide', 'licences'])
    const keyOf = (list: typeof before, name: string) => list.find(row => row.name === name)!.key
    for (const name of ['version', 'install guide', 'licences']) expect(keyOf(after, name)).toBe(keyOf(before, name))
    expect(new Set(after.map(row => row.key)).size).toBe(after.length)
  })

  test('rows keep keys of their own', () => {
    const keyed = (
      <SettingsCard>
        <Row key="a" name="a" />
        <Row key="b" name="b" />
      </SettingsCard>
    )
    expect(rows(keyed).map(row => row.key)).toEqual(['.$a', '.$b'])
  })
})
