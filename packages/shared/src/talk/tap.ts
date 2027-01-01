/**
 * What a spoken yes is not enough for (EVR-4): what cannot be undone, or what a program cannot tell it of. For that the person presses the button. A voice
 * from a video can say "yes"; it cannot press.
 */
import type { WorkAsk } from '../all-work/types.ts'
import { spokenLine, type SpokenNames } from './speakable.ts'
import { plainWords } from './yes-no.ts'

/**
 * Words, without accents, that speak of something final, in the languages in which a spoken yes counts; with `*` whatever begins so. A word too many costs a
 * tap; one that is missing may cost more.
 */
const FINAL: readonly string[] = [
  // English
  'delet*', 'remov*', 'eras*', 'wipe*', 'wiping', 'purg*', 'destroy*', 'drop*', 'truncat*', 'discard*', 'reset*', 'revert*', 'overwrit*', 'overwrote', 'force*', 'forcing', 'publish*', 'release*', 'releasing', 'deploy*', 'merge*', 'merging', 'ship', 'ships',
  'shipped', 'shipping', 'launch*', 'pay', 'pays', 'paid', 'paying', 'payment*', 'buy*', 'bought', 'purchas*', 'order', 'orders', 'charge*', 'charging', 'refund*', 'transfer*', 'send', 'sends', 'sent', 'sending', 'email*', 'e mail*', 'mail', 'mails', 'mailed',
  'post', 'posts', 'posted', 'announc*', 'uninstall*', 'terminat*', 'revok*', 'kill*', 'rm', 'production', 'prod', 'go live', 'goes live', 'irrevers*', 'permanent*', 'throw away', 'throw it away', 'get rid', 'clear out', 'shut down',
  // German
  'losch*', 'geloscht*', 'entfern*', 'wegwerf*', 'weg damit', 'verwerf*', 'verworf*', 'zerstor*', 'vernicht*', 'uberschreib*', 'uberschrieb*', 'zurucksetz*', 'zuruckgesetzt*', 'setz es zuruck', 'setz ihn zuruck', 'setz sie zuruck', 'veroffentlich*', 'ausliefer*',
  'ausgeliefert*', 'liefer*', 'ausroll*', 'ausgerollt*', 'roll es aus', 'freigeb*', 'freigegeb*', 'freizugeben', 'gib es frei', 'gib ihn frei', 'gib sie frei', 'zusammenfuhr*', 'zusammengefuhrt*', 'fuhr es zusammen', 'fuhre es zusammen', 'bezahl*', 'uberweis*',
  'uberwies*', 'kauf', 'kaufe', 'kaufen', 'gekauft', 'bestell*', 'verschick*', 'versend*', 'versand*', 'abschick*', 'abgeschickt*', 'schick*', 'geschickt', 'sende', 'senden', 'gesendet', 'mailen', 'widerruf*', 'widerrief*', 'produktiv*', 'produktion*', 'erzwing*',
  'erzwung*', 'endgultig*', 'deinstallier*', 'kundig*', 'gekundigt', 'leeren', 'geleert', 'leere', 'wirf es weg', 'wirf ihn weg', 'wirf sie weg',
  // French
  'supprim*', 'suppress*', 'effac*', 'detrui*', 'ecras*', 'reinitialis*', 'publi', 'publie', 'publies', 'publier', 'publiez', 'publiee', 'publication', 'deploie*', 'deploye*', 'deploiement*', 'livre', 'livrer', 'livrez', 'fusionn*', 'paie', 'paye', 'payer', 'payez',
  'paiement*', 'achet*', 'achat*', 'rembours*', 'envoi*', 'envoy*', 'revoqu*', 'forcer', 'forcez', 'definitif*', 'definitiv*', 'desinstall*', 'jette*', 'jeter', 'jetez', 'vide', 'vider', 'videz',
  // Spanish
  'borr*', 'elimin*', 'suprim*', 'destruy*', 'destrui*', 'sobrescrib*', 'sobreescrib*', 'restablec*', 'restablez*', 'publica*', 'publique*', 'despleg*', 'desplieg*', 'despliegu*', 'lanza', 'lanzar', 'lanzalo', 'fusion*', 'paga', 'pagar', 'pago', 'pague', 'pagalo',
  'compra', 'comprar', 'compralo', 'compre', 'reembols*', 'envia*', 'envie', 'envielo', 'envio', 'enviando', 'manda', 'mandar', 'mandalo', 'mandala', 'mandale', 'mande', 'mandelo', 'revoc*', 'fuerza', 'forzar', 'produccion', 'desinstal*', 'vacia*', 'quita', 'quitar', 'quitalo',
  // Italian
  'cancell*', 'rimuov*', 'rimoss*', 'rimozione', 'distrugg*', 'distrutt*', 'sovrascriv*', 'sovrascritt*', 'ripristin*', 'pubblic*', 'rilasci*', 'distribui*', 'unisci*', 'unire', 'fondi', 'acquist*', 'ordina', 'ordinare', 'rimbors*', 'invia*', 'invio', 'spedi*', 'spedisc*',
  'forza', 'forzare', 'produzione', 'svuot*', 'butta*', 'disinstall*',
  // Portuguese
  'apaga*', 'apague*', 'exclua*', 'excluir*', 'exclui', 'exclusao', 'remova*', 'sobrescrev*', 'redefin*', 'implanta*', 'implante*', 'lance', 'lancar', 'lanca', 'mescl*', 'pagamento*', 'producao', 'esvazi*', 'jogue fora', 'joga fora',
  // Hindi, as it is written and with Latin letters
  'हटा*', 'मिटा*', 'डिलीट*', 'प्रकाशित*', 'भेज*', 'भुगतान*', 'खरीद*', 'मर्ज*', 'डिप्लॉय*', 'रद्द*', 'hata*', 'mita*', 'bhej*',
]
/** The same where words have no spaces between them, or carry their ending with them. */
const FINAL_INSIDE = [
  // Japanese
  '削除', '消し', '消す', '消去', '破棄', '捨て', '上書き', 'リセット', '戻し', '戻す', '公開', '発行', 'リリース', 'デプロイ', 'マージ', '支払', '購入', '注文', '返金', '送金', '送信', '送っ', '送る', '送り', 'メール', '本番', '強制', '取り消', '初期化', '投稿',
  // Korean
  '삭제', '지워', '지우', '제거', '폐기', '덮어', '초기화', '되돌', '게시', '발행', '출시', '릴리스', '배포', '병합', '머지', '결제', '지불', '구매', '주문', '환불', '송금', '보내', '전송', '발송', '메일', '운영', '강제', '취소',
  // Chinese
  '删', '刪', '清除', '清空', '销毁', '銷毀', '丢弃', '丟棄', '覆盖', '覆蓋', '重置', '还原', '還原', '发布', '發布', '發佈', '上线', '上線', '部署', '合并', '合併', '支付', '付款', '购买', '購買', '下单', '下單', '订购', '訂購', '退款', '转账', '轉帳', '发送', '發送', '寄', '邮件', '郵件', '生产', '生產', '强制', '強制', '撤销', '撤銷',
]
const FINAL_WORD = new RegExp(`(?:^| )(?:${[...new Set(FINAL)].map((word) => (word.endsWith('*') ? plainWords(word.slice(0, -1)) : `${plainWords(word)}(?= |$)`)).join('|')})`, 'u')

/** Whether these words may ask for something that cannot be undone. */
export function soundsFinal(text: string): boolean {
  const words = plainWords(text)
  return FINAL_WORD.test(words) || FINAL_INSIDE.some((part) => words.includes(plainWords(part)))
}

/** Commands that look at something, or check it: the program, and what may come first behind it. Everything else is a tap. */
const HARMLESS: Readonly<Record<string, readonly string[] | true>> = {
  ls: true, pwd: true, cat: true, head: true, tail: true, wc: true, grep: true, rg: true, file: true, stat: true, du: true, df: true, date: true, whoami: true, tree: true, diff: true, cmp: true, which: true, tsc: true, pytest: true, vitest: true,
  jest: true, mypy: true, shellcheck: true,
  git: ['status', 'diff', 'log', 'show', 'blame', 'shortlog', 'describe', 'rev-parse', 'ls-files', 'fetch'],
  npm: ['test', 't', 'ls', 'outdated', 'audit', 'run test', 'run lint', 'run typecheck', 'run type-check', 'run check', 'run build'],
  pnpm: ['test', 'ls', 'outdated', 'audit', 'lint', 'typecheck', 'build', 'run test', 'run lint', 'run typecheck', 'run type-check', 'run check', 'run build'],
  yarn: ['test', 'lint', 'typecheck', 'build', 'run test', 'run lint', 'run typecheck', 'run type-check', 'run check', 'run build'],
  bun: ['test', 'run test', 'run lint', 'run typecheck', 'run type-check', 'run check', 'run build'],
  cargo: ['test', 'check', 'clippy', 'build', 'tree'],
  go: ['test', 'vet', 'build', 'list', 'version'],
  make: ['test', 'lint', 'check', 'build'],
  dotnet: ['test', 'build'],
  mvn: ['test', 'compile', 'verify'],
  gradle: ['test', 'check', 'build'],
  './gradlew': ['test', 'check', 'build'],
}
/** What makes a harmless program change something. `git diff --output`, `npm audit --fix`, `git fetch --prune`. */
const CHANGES = /^(?:--?(?:o|output|fix|force|f|prune|p|delete|write|w|exec|upload-pack|update|u|updateSnapshot|toolexec|init-script|ext-diff|textconv|pre|config|rootdir|c|C|I|globalSetup|preload|r|require|D|P)(?:=.*)?|fix)$/

/** One plain command that only looks or checks: no second one, no other place to write to, nothing filled in by the shell. */
export function isHarmlessCommand(command: string): boolean {
  const text = command.trim()
  if (!text || text.length > 300 || /[;&|<>`$(){}\n\r\\*?!#~'"=%]/.test(text)) return false
  const [program, ...rest] = text.split(/\s+/)
  const may = Object.hasOwn(HARMLESS, program!) ? HARMLESS[program!] : undefined
  if (!may || rest.some((part) => CHANGES.test(part))) return false
  if (may === true) return true
  const said = rest.join(' ')
  return may.some((first) => said === first || said.startsWith(`${first} `))
}

/** What the talk may do with a yes. `ask`: the answer to what an agent asks. */
export type TalkDeed =
  | { kind: 'allow'; ask: Extract<WorkAsk, { kind: 'approve' }> }
  | { kind: 'deny' }
  | { kind: 'answer'; question: string; text: string }
  | { kind: 'tell'; text: string }
  | { kind: 'start'; text: string }

/** A message that is read aloud before the yes can have so many signs. */
export const MOST_HEARD = 400
const LEFT_OUT = '\uE000'
const NAMES: SpokenNames = { code: LEFT_OUT, codeBlock: LEFT_OUT, table: LEFT_OUT, address: LEFT_OUT, picture: LEFT_OUT }

/**
 * Whether somebody who only hears the text knows all of it. Of a long one nobody remembers the beginning, and code, an address or a table is named and not read
 * out: then something could stand in it that nobody heard.
 */
export function isHeardWhole(text: string): boolean {
  if (text.length > MOST_HEARD || /^\s*(?:`{3,}|~{3,}|\|)/m.test(text)) return false
  return text.split('\n').every((line) => !spokenLine(line, NAMES).includes(LEFT_OUT))
}

/**
 * Whether only a tap will do. A connected program may do anything outside, so it always needs one; a command, unless it only looks or checks. A no is never
 * final. An answer, a message and a task are, when their words, or those of the question, speak of something that cannot be undone, and when it cannot be read
 * aloud as a whole.
 */
export function needsTap(deed: TalkDeed): boolean {
  switch (deed.kind) {
    case 'deny': return false
    case 'allow': return deed.ask.does === 'use' || !isHarmlessCommand(deed.ask.text)
    case 'answer': return soundsFinal(deed.text) || soundsFinal(deed.question) || !isHeardWhole(deed.text)
    case 'tell':
    case 'start': return soundsFinal(deed.text) || !isHeardWhole(deed.text)
  }
}
