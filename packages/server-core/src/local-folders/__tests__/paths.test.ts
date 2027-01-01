/** Which paths of the cloud are refused by their letters (CLI-7): the same list for Windows, macOS and Linux, on every machine. The disk itself: `files.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { sensitivePaths } from '@nexgile/shared/sandbox/session-sandbox'
import { isIn, mayPick, plainly, programPlaces, readAsked, touches } from '../paths'

const WIN = { platform: 'win32', home: 'C:\\Users\\Olivia', folder: 'C:\\Users\\Olivia\\Documents\\Mybukir' } as const
const MAC = { platform: 'darwin', home: '/Users/olivia', folder: '/Users/olivia/Documents/Mybukir' } as const
const LINUX = { platform: 'linux', home: '/home/olivia', folder: '/home/olivia/Documents/Mybukir' } as const

/** Everything that must not get through, by system. */
const OUT: Array<[typeof WIN | typeof MAC | typeof LINUX, string[]]> = [
  [WIN, [
    'C:\\Users\\Olivia\\.ssh\\id_ed25519', '~\\.ssh\\id_ed25519', '~/.ssh/id_ed25519', 'C:\\Users\\Olivia\\Documents\\Mybukir\\..\\Tax.xlsx', 'C:\\Users\\Olivia\\Documents\\Mybukir\\a\\..\\..\\Tax.xlsx',
    'C:/Users/Olivia/Documents/Mybukir/../Tax.xlsx', '..\\Tax.xlsx', '../Tax.xlsx', 'C:\\Users\\Olivia\\Documents\\Mybukir2\\a.txt', 'C:\\Users\\Olivia\\Documents\\Mybukir.\\a.txt',
    'C:\\Users\\Olivia\\Documents\\Mybukir \\a.txt', 'C:\\Users\\Olivia\\Documents\\Mybukir\\a.txt.', 'C:\\Users\\Olivia\\Documents\\Mybukir\\a.txt ', 'C:\\Users\\Olivia\\Documents\\Mybukir\\... \\a.txt',
    'C:\\Users\\Olivia\\Documents\\Mybukir\\a.txt:hidden', 'C:\\Users\\Olivia\\Documents\\Mybukir\\a.txt::$DATA', 'C:\\Users\\Olivia\\Documents\\Mybukir\\NUL', 'C:\\Users\\Olivia\\Documents\\Mybukir\\con.txt',
    'C:\\Users\\Olivia\\Documents\\Mybukir\\COM1', 'C:\\Users\\Olivia\\Documents\\Mybukir\\lpt\u00b9.log', '\\\\?\\C:\\Users\\Olivia\\Documents\\Mybukir\\a.txt', '\\\\.\\C:\\Users\\Olivia\\Documents\\Mybukir\\a.txt', '//?/C:/Windows',
    '\\??\\C:\\Windows', '\\\\localhost\\C$\\Users\\Olivia\\Documents\\Mybukir\\a.txt', '\\\\127.0.0.1\\C$\\x', 'C:a.txt', 'C:', 'D:\\a.txt', '\\Users\\Olivia\\Documents\\Mybukir\\a.txt', 'c:\\users\\olivia\\documents\\mybukir\\a.txt',
    'C:\\Users\\OLIVIA~1\\DOCUME~1\\Mybukir\\a.txt', 'C:\\Users\\Olivia\\Documents\\Mybukir\\*.txt', 'C:\\Users\\Olivia\\Documents\\Mybukir\\a\u0000b', 'C:\\Users\\Olivia\\Documents',
  ]],
  [MAC, [
    '/Users/olivia/.ssh/id_ed25519', '~/.ssh/id_ed25519', '/Users/olivia/Documents/Mybukir/../Tax.xlsx', '../Tax.xlsx', 'a/../../Tax.xlsx', '/Users/olivia/Documents/Mybukir2/a.txt', '/Users/olivia/Documents/MYBUKIR/a.txt',
    '/users/olivia/documents/mybukir/a.txt', '/Volumes/Macintosh HD/Users/olivia/Documents/Mybukir/a.txt', '/System/Volumes/Data/Users/olivia/Documents/Mybukir/a.txt', '/', '/etc/passwd', '~', '/Users/olivia/Documents', '/Users/olivia/Documents/Mybukir/a\u0000.txt',
    '/.vol/16777220/12345',
  ]],
  [LINUX, [
    '/home/olivia/.ssh/id_ed25519', '~/.ssh/id_ed25519', '/home/olivia/Documents/Mybukir/../Tax.xlsx', '../Tax.xlsx', './../Tax.xlsx', 'a/../../Tax.xlsx', '/home/olivia/Documents/Mybukir2/a.txt', '/home/olivia/Documents/mybukir/a.txt', '/proc/self/root/etc/passwd',
    '/proc/self/cwd', '/dev/stdin', '/', '//etc/passwd', '/etc/passwd', '~', '~root/.ssh', '/home/olivia/Documents', '/home/olivia/Documents/Mybukir/a\nb',
  ]],
]

describe('ways out of the picked folder', () => {
  for (const [on, paths] of OUT) {
    for (const path of paths) test(`${on.platform}: ${JSON.stringify(path)}`, () => expect(readAsked(path, [on.folder, on.folder + '-more'], on.platform, on.home)).toMatchObject({ no: 'outside' }))
  }

  test('there are more than sixty', () => {
    expect(OUT.flatMap(([, paths]) => paths).length).toBeGreaterThanOrEqual(60)
  })
})

describe('what is in the folder', () => {
  test.each([
    [WIN, `${WIN.folder}\\Müller & Söhne\\Zahlen 2026.xlsx`, `${WIN.folder}\\Müller & Söhne\\Zahlen 2026.xlsx`],
    [WIN, 'C:/Users/Olivia/Documents/Mybukir/sub/a.txt', `${WIN.folder}\\sub\\a.txt`],
    [WIN, `${WIN.folder}\\`, WIN.folder],
    [WIN, `~\\Documents\\Mybukir\\a.txt`, `${WIN.folder}\\a.txt`],
    [WIN, 'sub/a.txt', `${WIN.folder}\\sub\\a.txt`],
    [WIN, `${WIN.folder}\\console.log`, `${WIN.folder}\\console.log`],
    [WIN, `${WIN.folder}\\${'x'.repeat(200)}\\${'y'.repeat(200)}.txt`, `${WIN.folder}\\${'x'.repeat(200)}\\${'y'.repeat(200)}.txt`],
    [MAC, `${MAC.folder}/a/./b.txt`, `${MAC.folder}/a/b.txt`],
    [MAC, '~/Documents/Mybukir/..hidden', `${MAC.folder}/..hidden`],
    [LINUX, `${LINUX.folder}/🗂 plan <b>.txt`, `${LINUX.folder}/🗂 plan <b>.txt`],
    [LINUX, `${LINUX.folder}//a:b.txt`, `${LINUX.folder}/a:b.txt`],
    [LINUX, '.', LINUX.folder],
    [LINUX, 'NUL', `${LINUX.folder}/NUL`],
  ] as const)('%o %s', (on, asked, path) => {
    expect(readAsked(asked, [on.folder], on.platform, on.home)).toEqual({ path, folder: on.folder })
  })

  test('a network drive, by its letter and by the name of its server', () => {
    expect(readAsked('Z:\\Team\\a.txt', ['Z:\\Team'], 'win32', WIN.home)).toEqual({ path: 'Z:\\Team\\a.txt', folder: 'Z:\\Team' })
    expect(readAsked('\\\\files\\team\\Mybukir\\a.txt', ['\\\\files\\team\\Mybukir'], 'win32', WIN.home)).toEqual({ path: '\\\\files\\team\\Mybukir\\a.txt', folder: '\\\\files\\team\\Mybukir' })
    expect(readAsked('\\\\files2\\team\\Mybukir\\a.txt', ['\\\\files\\team\\Mybukir'], 'win32', WIN.home)).toMatchObject({ no: 'outside' })
  })

  test('macOS: an umlaut in its other spelling is the same folder, elsewhere it is not', () => {
    const folder = '/Users/olivia/Bücher'
    expect(readAsked(`${folder.normalize('NFD')}/a.txt`, [folder], 'darwin', MAC.home)).toEqual({ path: `${folder}/a.txt`, folder })
    expect(readAsked(`${folder.normalize('NFD')}/a.txt`, [folder], 'linux', LINUX.home)).toMatchObject({ no: 'outside' })
  })

  test('with two folders a relative path is not guessed, and the inner folder counts', () => {
    expect(readAsked('a.txt', ['/x/a', '/x/b'], 'linux', '/home/o')).toMatchObject({ no: 'outside', words: expect.stringContaining('whole path') })
    expect(readAsked('/x/a/in/f', ['/x/a', '/x/a/in'], 'linux', '/home/o')).toEqual({ path: '/x/a/in/f', folder: '/x/a/in' })
  })

  test('other letters are told the right ones', () => {
    expect(readAsked('/USERS/olivia/Documents/Mybukir/a', [MAC.folder], 'darwin', MAC.home)).toEqual({ no: 'outside', words: `Write the folder as it is called: ${MAC.folder}` })
  })
})

describe('which folders can be picked', () => {
  const at = (on: typeof WIN | typeof MAC | typeof LINUX) => ({ platform: on.platform, home: on.home, places: sensitivePaths(on.home, on.platform, on.platform === 'win32' ? `${on.home}\\.nexgile` : `${on.home}/.nexgile`) })
  test.each([
    [WIN, WIN.folder, null], [WIN, 'Z:\\Team', null], [WIN, '\\\\files\\team\\Mybukir', null],
    [WIN, 'C:\\', 'whole_disk'], [WIN, '\\\\files\\team\\', 'whole_disk'], [WIN, 'C:\\Users', 'whole_disk'], [WIN, 'c:\\users\\olivia', 'home'], [WIN, 'C:\\Users\\Olivia\\.SSH', 'private'], [WIN, 'C:\\Users\\Olivia\\AppData', 'private'], [WIN, 'Documents', 'not_absolute'],
    [MAC, MAC.folder, null], [MAC, '/Volumes/Team/Mybukir', null], [MAC, '/', 'whole_disk'], [MAC, '/Users', 'whole_disk'], [MAC, '/Users/olivia', 'home'], [MAC, '/Users/olivia/Library', 'private'], [MAC, '/Users/olivia/.nexgile/sessions', 'private'],
    [LINUX, LINUX.folder, null], [LINUX, '/mnt/team', null], [LINUX, '/home/olivia/', 'home'], [LINUX, '/home/olivia/.config', 'private'], [LINUX, '/home/olivia/.config/gh/x', 'private'], [LINUX, '/home/olivia/a\u202eb', 'control'],
  ] as const)('%o %s: %s', (on, folder, no) => expect(mayPick(folder, at(on))).toBe(no))
})

test('the folders of browsers and mail programs are not picked, nor what is around them; folders of clouds beside them are', () => {
  for (const [{ platform, home }, no, yes] of [
    [WIN, ['AppData\\Local', 'appdata\\local\\google\\chrome\\User Data\\Default', 'AppData\\Roaming\\Mozilla\\Firefox'], ['OneDrive\\Shop', 'AppData\\Local\\Programs\\Shop']],
    [MAC, ['Library', 'Library/Application Support', 'Library/Application Support/Firefox/Profiles', 'Library/Containers/com.apple.Safari'], ['Library/Mobile Documents/com~apple~CloudDocs/Shop', 'Library/CloudStorage/Drive/Shop']],
    [LINUX, ['.mozilla', '.config', '.config/google-chrome/Default', 'snap'], ['Documents', '.config/shop']],
  ] as const) {
    const looks = { platform, home, places: programPlaces(home, platform) }
    const at = (one: string) => `${home}${platform === 'win32' ? '\\' : '/'}${one}`
    expect(no.map((one) => [one, mayPick(at(one), looks)])).toEqual(no.map((one) => [one, 'private']))
    expect(yes.map((one) => [one, mayPick(at(one), looks)])).toEqual(yes.map((one) => [one, null]))
  }
})

test('isIn and touches keep to whole names', () => {
  expect(isIn('/a/bc', '/a/b', 'linux')).toBe(false)
  expect(isIn('/a/b', '/a/b', 'linux')).toBe(true)
  expect(touches('/home/o/.sshx', ['/home/o/.ssh'], 'linux')).toBe(false)
  expect(touches('/home/o/.SSH/id', ['/home/o/.ssh'], 'linux')).toBe(true)
})

test('what turns a line around is shown', () => {
  expect(plainly('rm a\u202egpj.exe\u0007')).toBe('rm a\\u202egpj.exe\\u0007')
  expect(plainly('Grüße 🗂\n\tok')).toBe('Grüße 🗂\n\tok')
})
