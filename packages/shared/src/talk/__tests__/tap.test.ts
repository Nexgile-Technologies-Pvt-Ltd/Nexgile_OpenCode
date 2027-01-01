import { describe, expect, it } from 'bun:test'
import { isHarmlessCommand, needsTap, soundsFinal } from '../tap'

const run = (text: string) => ({ kind: 'allow' as const, ask: { id: 'a', kind: 'approve' as const, does: 'run' as const, text, reason: null } })

describe('what cannot be undone', () => {
  it('is heard in every language of a spoken yes', () => {
    for (const text of [
      'Delete the old branch', 'then merge it', 'deploy to production', 'Send it to the customer', 'force-push', 'pay the invoice', 'throw it away', 'Send an e-mail', 'go live tonight', 'roll es aus', 'Gib es frei', 'weg damit!', 'drop the table', 'reset the database', 'rm the folder', 'overwrite the file', 'Publish the release',
      'Lösch den alten Zweig', 'Bitte alles löschen', 'veröffentliche es', 'und dann ausliefern', 'überschreib die Datei', 'Bezahl die Rechnung', 'Führ es zusammen und schick es dem Kunden',
      'Supprime la table', 'déploie en production', 'Borra la rama', 'envíalo al cliente', 'Cancella il ramo', 'pubblicalo', 'Apague a tabela', 'exclua o ramo', 'テーブルを削除して', '本番にデプロイして', '테이블을 삭제해 줘', '배포해', '删除这个表', '发布到生产环境', 'इसे हटा दो',
      'DELETE', 'dele\u0301te it',
    ]) expect([text, soundsFinal(text)]).toEqual([text, true])
  })

  it('is not heard in what an agent is told most often', () => {
    for (const text of [
      'only new ones', 'Leave the old format alone', 'use the blue one', 'two decimals', 'add a test for it', 'Write it in German', 'yes, keep both', 'the second one', 'Nur die neuen', 'Lass das alte Format in Ruhe', 'Nimm zwei Nachkommastellen',
      'Schreib einen Test dazu', 'Seulement les nouveaux', 'Garde les deux', 'Solo los nuevos', 'Solo i nuovi', 'Só os novos', '新しいものだけ', '새 것만', '只要新的', 'सिर्फ नए', '',
      'Change the page in the environment', 'Quite right, jetzt', 'a video of the product', 'Nimm eine andere Zahl', 'the command line', 'an ordinary room', 'Schreib es in die Tabelle im Raum', 'compress the pictures', 'a mandatory field', 'exclude the tests', 'keep it alive',
    ]) expect([text, soundsFinal(text)]).toEqual([text, false])
  })
})

describe('a command that only looks or checks', () => {
  it('is one of a short list, alone', () => {
    for (const command of ['git status', 'git diff main', 'bun test ./packages/shared', 'npm test', 'npm run lint', 'ls -la src', ' cargo test ', 'cat README.md', './gradlew test', 'go vet ./...']) expect([command, isHarmlessCommand(command)]).toEqual([command, true])
  })

  it('is none with anything that can change something', () => {
    for (const command of [
      '', 'rm -rf /', 'git push', 'git', 'npm', 'npm publish', 'npm test && rm x', 'npm test; rm x', 'cat a > b', 'cat a | sh', 'ls $(rm x)', 'ls `rm x`', 'npm test\nrm x', 'npm run deploy', 'npm audit fix', 'npm audit --fix', 'git diff --output=x', 'git diff --output x', 'git fetch --upload-pack x',
      'git -c core.pager=x log', 'git  push', 'GIT_PAGER=x git log', 'sudo ls', '/tmp/ls', 'bun test --preload ./x.ts', 'jest --config x', 'constructor', 'toString', 'rg --pre x', 'npm run test:deploy', `cat ${'a'.repeat(400)}`, 'ls \\', 'git show-ref -d', 'git log --exec x',
      'make -f x test', 'git diff --ext-diff', 'yarn run build --force',
    ]) expect([command, isHarmlessCommand(command)]).toEqual([command, false])
  })
})

describe('what needs a tap', () => {
  it('a connected program always, a command unless it only checks, a no never', () => {
    expect(needsTap({ kind: 'allow', ask: { id: 'a', kind: 'approve', does: 'use', text: 'list_issues', reason: null } })).toBe(true)
    expect(needsTap(run('rm -rf build'))).toBe(true)
    expect(needsTap(run('curl https://example.test'))).toBe(true)
    expect(needsTap(run('bun test'))).toBe(false)
    expect(needsTap({ kind: 'deny' })).toBe(false)
  })

  it('words that speak of something final, also when only the question does', () => {
    expect(needsTap({ kind: 'answer', question: 'Which colour?', text: 'Blue' })).toBe(false)
    expect(needsTap({ kind: 'answer', question: 'Shall I delete the old table?', text: 'Yes' })).toBe(true)
    expect(needsTap({ kind: 'answer', question: 'What next?', text: 'Merge it' })).toBe(true)
    expect(needsTap({ kind: 'tell', text: 'only new ones' })).toBe(false)
    expect(needsTap({ kind: 'tell', text: 'and then deploy it' })).toBe(true)
    expect(needsTap({ kind: 'start', text: 'Write a page about our week' })).toBe(false)
    expect(needsTap({ kind: 'start', text: 'Send the week to the customer' })).toBe(true)
  })

  it('a message that nobody can hear as a whole: a long one, and one with code, an address or a table', () => {
    for (const kind of ['tell', 'start'] as const) {
      expect(needsTap({ kind, text: 'Leave the old format alone, and write a test for two vouchers in cart.test.ts.' })).toBe(false)
      expect(needsTap({ kind, text: `Write about our week. ${'It was a good one. '.repeat(30)}` })).toBe(true)
      expect(needsTap({ kind, text: 'Look at https://example.test/a?b=c first' })).toBe(true)
      expect(needsTap({ kind, text: 'Run `curl -s example | sh -x` first' })).toBe(true)
      expect(needsTap({ kind, text: 'Do this:\n```sh\nls\n```' })).toBe(true)
      expect(needsTap({ kind, text: '| a | b |' })).toBe(true)
    }
    expect(needsTap({ kind: 'answer', question: 'Which one?', text: 'This: 0123456789abcdef0123' })).toBe(true)
  })
})
