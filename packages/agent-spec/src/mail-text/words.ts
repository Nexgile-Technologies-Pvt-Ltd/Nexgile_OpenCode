/**
 * What mail programs write above an older mail, in the languages in which they do. Most of it is found without a language: a line that ends with a
 * colon, holds an address or a time, and has a quote below it. Where nothing but words tells an older mail from a text, only these count, and a mail
 * in a language that is missing here stays whole.
 */

const lower = (words: string): ReadonlySet<string> => new Set(words.split('|').map((word) => word.trim().toLowerCase()))

/** "-----Original Message-----" */
export const ORIGINAL = lower(
  'Original Message|Original Appointment|Original Email|Original-Nachricht|Originalnachricht|Ursprüngliche Nachricht|Ursprünglicher Termin|Originalmail|Message d’origine|Message d\'origine|Message original|Rendez-vous d\'origine|Mensaje original|' +
    'Missatge original|Messaggio originale|Mensagem original|Oorspronkelijk bericht|Origineel bericht|Oprindelig meddelelse|Opprinnelig melding|Originalmeddelande|Ursprungligt meddelande|Ursprungligt mail|Alkuperäinen viesti|Alkuperäinen sähköposti|' +
    'Wiadomość oryginalna|Oryginalna wiadomość|Původní zpráva|Pôvodná správa|Eredeti üzenet|Mesaj original|Mesajul original|Orijinal İleti|Orijinal Mesaj|Orijinal E-posta|Исходное сообщение|Оригинальное сообщение|Первоначальное сообщение|' +
    'Вихідне повідомлення|Оригінальне повідомлення|Оригинално съобщение|Αρχικό μήνυμα|Izvorna poruka|Originalna poruka|Izvirno sporočilo|הודעה מקורית|الرسالة الأصلية|元のメッセージ|原始邮件|原始郵件|邮件原件|原始訊息|원본 메시지|원본 메일|Thư gốc|Pesan Asli|ข้อความต้นฉบับ',
)

/** "---------- Forwarded message ---------" and "Begin forwarded message:" */
export const FORWARDED = lower(
  'Forwarded message|Begin forwarded message|Forwarded by|Weitergeleitete Nachricht|Anfang der weitergeleiteten Nachricht|Weitergeleitete E-Mail|Message transféré|Message transmis|Début du message transféré|Début du message réexpédié|' +
    'Mensaje reenviado|Inicio del mensaje reenviado|Missatge reenviat|Messaggio inoltrato|Inizio messaggio inoltrato|Messaggio Inoltrato|Mensagem encaminhada|Início da mensagem encaminhada|Mensagem reencaminhada|Doorgestuurd bericht|Begin doorgestuurd bericht|' +
    'Videresendt meddelelse|Start på videresendt besked|Videresendt melding|Videresendt e-post|Vidarebefordrat meddelande|Vidarebefordrat mejl|Vidarebefordrat brev|Edelleenlähetetty viesti|Välitetty viesti|Wiadomość przekazana dalej|Przesłana wiadomość|' +
    'Treść przekazanej wiadomości|Początek przekazywanej wiadomości|Przeposlaná zpráva|Přeposlaná zpráva|Preposlaná správa|Továbbított üzenet|Továbbított levél|Mesaj redirecționat|Yönlendirilen ileti|Yönlendirilmiş ileti|İletilen ileti|Forwarded mesaj|' +
    'Пересылаемое сообщение|Перенаправленное сообщение|Начало переадресованного сообщения|Переслане повідомлення|Препратено съобщение|Προωθημένο μήνυμα|Proslijeđena poruka|Prosleđena poruka|Posredovano sporočilo|הודעה שהועברה|رسالة مُعاد توجيهها|' +
    '転送メッセージ|転送されたメッセージ|转发的邮件|转发邮件|被转发的邮件|轉寄郵件|轉寄的郵件|전달된 메시지|전달된 메일|Thư đã chuyển tiếp|Pesan terusan|ข้อความที่ส่งต่อ',
)

/** How a mail program names the lines of an older mail: who wrote it, when, to whom, and about what. */
export interface HeadWords { from: ReadonlySet<string>; at: ReadonlySet<string>; to: ReadonlySet<string>; subject: ReadonlySet<string> }
export const HEAD: HeadWords = {
  from: lower('From|Von|De|Da|Van|Fra|Från|Lähettäjä|Od|Feladó|De la|Expéditeur|Remitente|Mittente|Remetente|Kimden|Gönderen|От|Від|Από|Šalje|Pošiljatelj|מאת|من|差出人|送信者|发件人|寄件者|寄件人|보낸 사람|보낸사람|Từ|Dari|จาก'),
  at: lower(
    'Sent|Date|Sent at|Gesendet|Gesendet am|Datum|Datum/Uhrzeit|Envoyé|Envoyé le|Date d\'envoi|Enviado|Enviado el|Enviado em|Enviada em|Enviada|Enviat|Fecha|Data|Inviato|Inviata|Data invio|Verzonden|Verzonden op|Sendt|Skickat|Skickad|Skickat den|Dato|Lähetetty|Päivämäärä|Päiväys|Wysłano|Wysłane|' +
      'Odesláno|Odoslané|Dátum|Elküldve|Küldve|Trimis|Dată|Gönderildi|Gönderme Tarihi|Gönderilme Tarihi|Tarih|Отправлено|Дата|Надіслано|Изпратено|Στάλθηκε|Ημερομηνία|Poslano|Poslato|נשלח|תאריך|تاريخ الإرسال|التاريخ|تم الإرسال|送信日時|日付|日時|发送时间|发送日期|日期|傳送時間|寄件日期|傳送日期|보낸 날짜|날짜|Đã gửi|Ngày|Dikirim|Tanggal|ส่ง|วันที่',
  ),
  to: lower('To|An|À|A|Para|Per|Aan|Til|Till|Vastaanottaja|Do|Komu|Címzett|Către|Kime|Alıcı|Кому|До|Προς|Za|Prima|אל|إلى|宛先|收件人|收件者|받는 사람|받는사람|Đến|Tới|Kepada|ถึง'),
  subject: lower('Subject|Betreff|Objet|Asunto|Assumpte|Oggetto|Assunto|Onderwerp|Emne|Ämne|Aihe|Temat|Předmět|Predmet|Tárgy|Subiect|Konu|Тема|Относно|Θέμα|Zadeva|נושא|الموضوع|件名|主题|主題|主旨|제목|Chủ đề|Perihal|Subjek|เรื่อง|หัวเรื่อง'),
}

/** How a mail program says "wrote". At the end of a line it is enough. In it, with a day and a time before it: "Am 03.01.2027 um 10:12 schrieb Anna Meier". */
const VERBS =
  'wrote|writes|schrieb|schreibt|a écrit|ha escrito|escribió|va escriure|ha scritto|escreveu|schreef|heeft geschreven|skrev|kirjoitti|napisał(?:\\(a\\)|a)?|napsal(?:\\(a\\)|a)?|napísal(?:\\(a\\)|a)?|(?:ezt )?írta|a scris|' +
  '(?:şunu |şunları )?yazdı|написал(?:\\(а\\)|а)?|написав(?:\\(ла\\))?|пише|έγραψε|je napisa[ol](?:\\/la|la)?|je napisal(?:\\(a\\)|a)?|đã viết|menulis|เขียนว่า|כתב(?:\\/ה|ה)?|كتب(?:ت)?'
export const WROTE = new RegExp(`(?:^|[\\s,>)"”])(?:${VERBS})\\s*:?$|(?:写道|寫道|님이 작성|さんは書きました|のメッセージ|書きました)\\s*[:：]?$`, 'iu')
export const WROTE_IN = new RegExp(`\\s(?:${VERBS})\\s`, 'iu')

/** How a mail program begins such a line, so that one that is broken over several lines is taken whole. */
export const BEGINS =
  /^(?:on|am|le|el|il|em|op|den|w dniu|dne|dňa|στις|vào|pada|в|à|ma|ke|kl|il giorno|no dia|a les|il\b|mon|tue|wed|thu|fri|sat|sun|mo|di|mi|do|fr|sa|so|lun|mar|mer|jeu|ven|sam|dim|mié|jue|vie|sáb|dom|gio|seg|ter|qua|qui|sex|sáb|ma|wo|vr|za|zo|man|tir|ons|tor|fre|lør|søn|mån|tis|lör|sön|pon|wt|śr|czw|pt|sob|niedz|po|út|st|čt|pá|so|ne|пн|вт|ср|чт|пт|сб|вс|нд)[\s.,]|^\p{Nd}{1,4}\s?[-./年년\s]/iu

/** What stands before the subject of an answer, and of a mail that is passed on. https://en.wikipedia.org/wiki/List_of_email_subject_abbreviations */
const ANSWERS = 're|aw|antw|ref|réf|rép|rif|r|sv|vs|odp|ynt|yanit|yanıt|ατ|απ|σχετ|на|vá|ha|bls|回复|回覆|答复|答覆|返信|답장|회신|השב|رد|ตอบ|trả lời|bal'
const PASSES_ON = 'fw|fwd|wg|tr|rv|enc|i|inoltro|doorst|vb|vl|vs|pd|továbbítás|tov|ilt|i̇lt|πρθ|fyi|转发|轉寄|転送|전달|הועבר|إعادة توجيه|ส่งต่อ|chuyển tiếp|trs'
const before = (words: string): RegExp => new RegExp(`^\\s*(?:${words})\\s*(?:[\\[(]\\d{1,3}[\\])]|\\^\\d{1,3})?\\s*[:：]`, 'iu')
/** "VS" is an answer in Finland and passes a mail on in Denmark and Norway. So it says nothing. */
const SAYS_NOTHING = before('vs')

/** What its subject says of a mail. Null: nothing. Only what stands first counts: "Re: Fwd: Order" is an answer. */
export function kindOf(subject: string): 'answer' | 'passed_on' | null {
  if (SAYS_NOTHING.test(subject)) return null
  return before(ANSWERS).test(subject) ? 'answer' : before(PASSES_ON).test(subject) ? 'passed_on' : null
}
