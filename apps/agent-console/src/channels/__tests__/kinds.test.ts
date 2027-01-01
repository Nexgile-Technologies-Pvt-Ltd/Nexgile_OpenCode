import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { channelName } from '../kinds.ts'

test('chat programs have their names, a program of the company that somebody decided through has that of its access key, and a new kind stands as it is', () => {
  const names = (language: 'en' | 'de') => ['slack', 'teams', 'grpc:Portal', 'grpc:', 'mumble'].map((kind) => channelName(textsOf(language), kind))
  expect(names('en')).toEqual(['Slack', 'Microsoft Teams', 'the program "Portal" (gRPC)', 'the program "" (gRPC)', 'mumble'])
  expect(names('de')[2]).toBe('dem Programm „Portal“ (gRPC)')
  // the name of a key is text of somebody else: signs that nobody sees are shown
  expect(channelName(textsOf('en'), 'grpc:Por\u202etal')).not.toContain('\u202e')
})
