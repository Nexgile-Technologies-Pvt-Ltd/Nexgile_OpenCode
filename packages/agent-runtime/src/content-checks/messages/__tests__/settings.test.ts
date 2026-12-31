/** CTL-13: passwords and keys by the name before them. What is found stands in `pieces.ts` and `later-keys.ts`; here is what must stay as it is, and how long it takes. */
import { describe, expect, test } from 'bun:test'
import { secretsInSettings } from '@nexgile/agent-spec/secrets'
import { findInText, askedWith } from '../../find.ts'

const marked = (text: string): string[] => secretsInSettings(text).map(([start, end]) => text.slice(start, end))

describe('a name of a password without a password', () => {
  test.each([
    // code that works with one
    'const password = req.body.password1', 'password: await hash(input)', 'token = nextToken2()', 'if (password === other.password2) return', 'const { password, token } = await readBody(req)',
    'function check(password: string, token: Uint8Array): boolean', 'interface A {\n  password: string\n  token: Uint8Array\n  secret?: string | null\n}', 'type Secret = { key: Base64Url }',
    'apiKey: process.env.API_KEY2', 'api_key=os.environ["KEY1"]', "password: ${{ secrets.DB_PASSWORD_2 }}", 'password = "${var.db_password1}"', 'PASSWORD=$DB_PASSWORD1', 'password: {{ .Values.pw1 }}', 'token: <your-token-1>',
    // a list of names
    '(`APP_EMAIL2`, `APP2_PASSWORD`, `APP2_OTP_KEY`)', "['DB_PASSWORD', 'S3_ACCESS_KEY']",
    'const secretKey = keys[0]', 'setPassword(value1)', 'user!.token2.trim()',
    // what is said about them
    'password_policy: min8chars', 'password_min_length=12', 'tokenType: "bearer2"', 'token_expires_in=3600', 'passwordHash: "sha256"', 'secret_name = "db/shop2"', 'PASSWORD_FILE=/run/secrets/db1', 'password-hint: "born 1980"',
    '"password": "Password"', '"login.password": "Kennwort"', "type: 'password'", '<input type="password" name="pw1">', '<label>Password</label>',
    // what stands in for one
    'password: changeme', 'password=password', 'PASSWORD=', 'token: null', 'secret: "xxxxxxxx"', 'password: "********"', 'API_KEY=your-api-key-1',
    // sentences
    'The password is required and has at least 8 characters.', 'A token is valid for 24hours only.', 'Passwords are hashed with bcrypt, tokens with sha256.', 'Our password policy of 2024 is strict.', 'I lost my password in room 12.',
    'Tokens per minute: 40000', 'max tokens: 4096', 'The secret of good code is short2 functions', 'the key is on the table', 'keyboard: qwerty12', 'monkey: "banana12"', 'primary key: order_id2', 'compass: "north12"', 'bypass=route12',
    // a sign of a value that is hidden already
    'DB_PASSWORD=[key 1 kfzqt]', 'password: "[key 1 kfzqt]"', 'the password is [key 1 kfzqt]',
    // the digest of a package
    `"integrity": "sha512-${'aB3dE5fG7h'.repeat(8)}aB3dE5=="`,
  ])('%s', (text) => {
    expect(marked(text)).toEqual([])
  })
})

test('the value is marked alone, and what stands around it stays to read', () => {
  expect(marked('DB_USER=shop\nDB_PASSWORD=Tr4bant!x9 # the old one\nDB_PORT=5432')).toEqual(['Tr4bant!x9'])
  expect(marked('{"user":"shop","password":"a\\nb7!c","port":5432}')).toEqual(['a\\nb7!c'])
  expect(marked('The password is Tr4bant!x9.')).toEqual(['Tr4bant!x9'])
  expect(marked('see ?access_token=0f9e8d7c6b5a49382716&page=2')).toEqual(['0f9e8d7c6b5a49382716'])
  expect(marked('PASSWORD_1=eins11 PASSWORD_2=zwei22')).toEqual(['eins11', 'zwei22'])
})

test('of two that lie over each other nothing is left', () => {
  const key = ['sk', '_live_'].join('') + 'a1B2'.repeat(6)
  const text = `password="x,${key}" and`
  const [hit, ...more] = findInText(text, askedWith(['secret'], { secretsByName: true }))
  expect(more).toEqual([])
  expect(hit!.value).toBe(`x,${key}`)
})

test('only where somebody asks for them: a text of the Runtime is read as it was', () => {
  expect(findInText('DB_PASSWORD=Tr4bant!x9', askedWith(['secret'], {}))).toEqual([])
  expect(findInText('DB_PASSWORD=Tr4bant!x9')).toEqual([])
})

test('no text makes it slow', () => {
  const LONG = 200_000
  const fill = (piece: string) => piece.repeat(Math.ceil(LONG / piece.length)).slice(0, LONG)
  for (const piece of [
    'password', 'password ', 'password=', 'password="', "password='", 'password: ', 'password_', 'PASSWORD_A', 'password of ', 'password of a ', 'token is ', '<password', '<password ', '--password ', 'curl -u a ', 'docker login ', 'mysql ', 'redis-cli ',
    'password(', 'password("a", ', 'password  x', 'password\\\\\\', 'secret key ', 'a=', 'aB3/', '=', ' ', '\n', 'Authorization: ', 'key', 'IDENTIFIED WITH ',
  ]) {
    const text = fill(piece)
    const from = performance.now()
    secretsInSettings(text)
    expect([piece, performance.now() - from < 2_000]).toEqual([piece, true])
  }
}, 60_000)
