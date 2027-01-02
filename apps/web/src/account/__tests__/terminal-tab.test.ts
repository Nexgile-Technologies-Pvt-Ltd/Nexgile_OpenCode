/** CLI-1: which system the page of the terminal program shows first, and the commands that it gives. */
import { expect, test } from 'bun:test'
import { terminalInstallCommand } from '@nexgile/shared/nexgile-services'
import en from '@nexgile/shared/i18n/locales/en.json'
import { cloudCommand, signInCommand, systemOf } from '../TerminalTab'

test('the system of the person, and Linux for one that nobody knows', () => {
  expect(systemOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows')
  expect(systemOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('macos')
  expect(systemOf('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux')
  expect(systemOf('')).toBe('linux')
})

test('the commands', () => {
  expect(terminalInstallCommand('linux')).toBe('curl -fsSL https://code.nexgile.com/install-terminal.sh | sh')
  expect(terminalInstallCommand('macos')).toBe(terminalInstallCommand('linux'))
  expect(terminalInstallCommand('windows')).toBe('irm https://code.nexgile.com/install-terminal.ps1 | iex')
  // As somebody copies it into a shell: the words of the task are one word of it
  expect(cloudCommand(en['web.account.terminal.cloudTask']).match(/"[^"]+"|\S+/g)).toEqual(['nexgile', 'cloud', 'run', '--here', '--watch', '"Repair the test that fails"'])
  expect(cloudCommand('Répare « $(l\'essai) » "qui" échoue !')).toBe('nexgile cloud run --here --watch "Répare « (l\'essai) » qui échoue "')
  expect(signInCommand('https://app.example.com')).toBe('nexgile login cloud https://app.example.com')
})
