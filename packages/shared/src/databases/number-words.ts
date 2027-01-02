/**
 * ACR-6 (docs/cloud/data-questions.md, "No number of the agent's own"): how a language writes a month, a day, a quarter, "million", "about" and "the last 90 days". `given-numbers.ts` knows English and
 * German by itself and reads the others with this list: without it "2026年12月" has a twelve that nobody gave, and the sentence with the turnover is left out of a right answer.
 *
 * A word here only says what a number is about. None of them gives one. Browser-safe: no Node imports.
 */

/** A list of words as one part of a pattern. "_" stands for a blank in a word of two. */
const any = (...lists: readonly string[]): string => `(?:${lists.join(' ').trim().split(/\s+/).map((one) => one.replaceAll('_', ' ')).join('|')})`;
/** A letter with a mark can be one sign or two. The texts come with what `normalize` makes of it. */
const oneForm = (words: string): string => words.normalize('NFKC');

// ── months, days and quarters ───────────────────────────────────────────────

const ENGLISH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
/** Twelve patterns for each language, with the endings that a month has in it. The languages whose months `given-numbers.ts` reads itself are not here. */
const MONTHS: Readonly<Record<string, string>> = {
  pt: 'janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro',
  // Swedish, Danish and Norwegian
  nordic: 'januari? februari? mars|marts april maj juni juli augusti? september oktober november desember',
  ru: 'январ{} феврал{} март{} апрел{} ма[йяею] июн{} июл{} август{} сентябр{} октябр{} ноябр{} декабр{}'.replaceAll('{}', String.raw`(?:ь|я|е|ю|а|у|[её]м|ом|ь?ск\p{L}+)?`),
  uk: 'січ{} лют(?:ий|ого|ому|им) берез{} квіт{} трав{} черв{} лип{} серп{} верес{} жовт{} листопад[аіу]? груд{}'.replaceAll('{}', '(?:ень|ня|ні|нем)'),
  bg: 'януари февруари март април май юни юли август септември октомври ноември декември',
  pl: 'stycz{} lut(?:y|ego|ym) mar(?:zec|ca|cu) kwie(?:cień|tnia|tniu) maj[au]? czerw(?:iec|ca|cu) lip(?:iec|ca|cu) sierp{} wrze(?:sień|śnia|śniu) październik[au]? listopad(?:a|u|zie)? grud(?:zień|nia|niu)'.replaceAll('{}', '(?:eń|ień|nia|niu)'),
  cs: 'led{} únor[au]? břez{} dub{} květ{} červ{} červen(?:ec|ce|ci) srp{} září říj{} listopadu? prosin(?:ec|ce|ci)'.replaceAll('{}', '(?:en|na|nu)'),
  sk: 'január[ai]? február[ai]? mar(?:ec|ca|ci) apríla? mája? júna? júla? augusta? septemb(?:er|ra|ri) októb(?:er|ra|ri) novemb(?:er|ra|ri) decemb(?:er|ra|ri)',
  hu: 'január{} február{} március{} április{} május{} június{} július{} augusztus{} szeptember{} október{} november{} december{}'.replaceAll('{}', String.raw`\p{L}{0,5}`),
  fi: 'tammikuu{} helmikuu{} maaliskuu{} huhtikuu{} toukokuu{} kesäkuu{} heinäkuu{} elokuu{} syyskuu{} lokakuu{} marraskuu{} joulukuu{}'.replaceAll('{}', String.raw`\p{L}{0,4}`),
  ro: 'ianuarie februarie martie aprilie mai iunie iulie august septembrie octombrie noiembrie decembrie',
  tr: 'ocak şubat mart nisan mayıs haziran temmuz ağustos eylül ekim kasım aralık',
  el: 'ιανου[αά]ρ{} φεβρου[αά]ρ{} μ[αά]ρτ{} απρ[ιί]λ{} μ[αά][ιϊΐί]{} ιο[υύ]ν{} ιο[υύ]λ{} α[υύ]γο[υύ]στ{} σεπτ[εέ]μβρ{} οκτ[ωώ]βρ{} νο[εέ]μβρ{} δεκ[εέ]μβρ{}'.replaceAll('{}', String.raw`\p{L}{1,4}`),
  id: 'januari februari maret april mei juni juli agustus september oktober november desember',
  // "in December" and "and December" are one word in Hebrew and in Arabic
  he: '{}ינואר {}פברואר {}(?:מרץ|מרס) {}אפריל {}מאי {}יוני {}יולי {}אוגוסט {}ספטמבר {}אוקטובר {}נובמבר {}דצמבר'.replaceAll('{}', '[בלמהוש]{0,3}'),
  ar: '{}يناير {}فبراير {}مارس {}[أإا]بريل {}مايو {}يونيو {}يوليو {}[أا]غسطس {}سبتمبر {}[أا]كتوبر {}نوفمبر {}ديسمبر'.replaceAll('{}', '[وفبل]{0,2}'),
  levant: '{}كانون_الثاني {}شباط {}[آا]ذار {}نيسان {}[أا]يار {}حزيران {}تموز {}[آا]ب {}[أا]يلول {}تشرين_الأول {}تشرين_الثاني {}كانون_الأول'.replaceAll('{}', '[وفبل]{0,2}'),
  maghreb: 'جانفي فيفري مارس أفريل ماي جوان جويلية|يوليوز أوت|غشت سبتمبر|شتنبر أكتوبر نوفمبر|نونبر ديسمبر|دجنبر',
  hi: 'जनवरी फरवरी|फ़रवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर|सितम्बर अक्टूबर|अक्तूबर नवंबर|नवम्बर दिसंबर|दिसम्बर',
};
/** How they are shortened. Many of these are words too ("led", "set", "mar"), so they only count between a day and a year. */
const SHORT: readonly string[] = [
  'janv fév mars avr mai juin juil août sept oct nov déc', 'gen feb mar apr mag giu lug ago set ott nov dic', 'jan fev mar abr mai jun jul ago set out nov dez', 'ene feb mar abr may jun jul ago sept|sep oct nov dic', 'jan feb mrt apr mei jun jul aug sep okt nov dec',
  'янв февр?|фев март? апр мая?|май июн июл авг сент?|сен окт нояб?|ноя дек', 'січ лют бер квіт? трав?|тра черв?|чер лип серп?|сер вер жовт?|жов лист?|лис груд?|гру', 'sty lut mar kwi maj cze lip sie wrz paź lis gru', 'led úno bře dub kvě čvn čvc srp zář říj lis pro',
  'jan febr? márc? ápr máj jún júl aug szept? okt nov dec', 'ian feb mar apr mai iun iul aug sept oct noi?|nov dec', 'oca şub mar nis may haz tem ağu eyl eki kas ara', 'ιαν φεβ μαρ|μάρ απρ μαΐ|μάι|μαϊ ιουν|ιούν ιουλ|ιούλ αυγ|αύγ σεπτ? οκτ νοε|νοέ|νοεμ|νοέμ δεκ',
  'jan feb mar apr mei jun jul agu sep okt nov des', 'ב?ינו ב?פבר ב?מרץ ב?אפר ב?מאי ב?יוני ב?יולי ב?אוג ב?ספט ב?אוק ב?נוב ב?דצמ', 'जन फर|फ़र मार्च अप्रैल मई जून जुल|जुला अग सित अक्टू|अक्तू नव|नवं दिस|दिसं',
];
const groupsOf = (lists: readonly string[]): string => ENGLISH.map((_, at) => `(${lists.map((names) => oneForm(names.split(' ')[at]!.replaceAll('_', ' '))).join('|')})`).join('|');
const A_MONTH = new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}-])(?:${groupsOf(Object.values(MONTHS))})(?![\p{L}\p{M}])`, 'giu');
const YEAR = String.raw`(?:19|20|21)\d\d`;
/** "23 déc. 2026", "23 de dez. de 2026" and "2026. dec. 23." */
const SHORTENED = new RegExp(String.raw`(?:(?<=(?<!\d)\d{1,2}\.?\s(?:de\s)?)(?:${groupsOf(SHORT)})[.॰׳'’]?(?=,?\s(?:de\s)?${YEAR}(?!\d))|(?<=(?<!\d)${YEAR}\.?\s)(?:${groupsOf(SHORT)})\.?(?=\s\d{1,2}(?!\d)))`, 'giu');
const M = String.raw`(1[0-2]|0?[1-9])`;
const D = String.raw`(3[01]|[12]\d|0?[1-9])`;
const MONTH_SIGN = String.raw`\s?[月월](?![가-힣]?간)`;
const DAY_SIGN = String.raw`\s?[日号號일]`;
const TO = String.raw`\s*(?:[-–—~〜～]|から|より|至|到|부터|에서)\s*`;
const HAN = '〇一二三四五六七八九';
const small = (signs: string): number => (/^\d+$/.test(signs) ? Number(signs) : signs.startsWith('十') ? 10 + Math.max(0, HAN.indexOf(signs[1] ?? '〇')) : signs.length === 1 ? HAN.indexOf(signs) : 0);
const two = (number: string): string => number.padStart(2, '0');
const month = (number: string): string => ENGLISH[Number(number) - 1]!;
/** What East Asian and Vietnamese texts write with numbers alone, in the words that are read elsewhere. The longer ones first. */
const IN_NUMBERS: ReadonlyArray<readonly [RegExp, (...found: string[]) => string]> = [
  // the years of an emperor
  [/(令和|平成|昭和)\s?(元|\d{1,2})\s?年/gu, (_, era, year) => `${{ 令和: 2018, 平成: 1988, 昭和: 1925 }[era as '令和']! + (year === '元' ? 1 : Number(year))}年`],
  [/(?<![〇零一二三四五六七八九十百千万])[一二][〇零一二三四五六七八九]{3}(?=\s?年)/gu, (year) => [...year!].map((sign) => Math.max(0, HAN.indexOf(sign))).join('')],
  [/(?<![一二三四五六七八九十百千万])(十[一二]?|[一二三四五六七八九])(?=月(?!間))/gu, (sign) => String(small(sign!))],
  // "12月1日から31日" and "10～12月"
  [new RegExp(String.raw`(?:(?<!\d)(${YEAR})\s?[年년]\s?)?(?<!\d)${M}${MONTH_SIGN}\s?${D}(?:${DAY_SIGN})?${TO}${D}${DAY_SIGN}(?:まで|까지)?`, 'gu'), (_, y, m, a, b) => ` ${a} to ${b} ${month(m!)} ${y ?? ''} `],
  [new RegExp(String.raw`(?:(?<!\d)(${YEAR})\s?[年년]\s?)?(?<!\d)${M}${TO}${M}${MONTH_SIGN}`, 'gu'), (_, y, a, b) => ` ${month(a!)} ${y ?? ''} to ${month(b!)} ${y ?? ''} `],
  [new RegExp(String.raw`(?<!\d)(${YEAR})\s?[年년]\s?${M}${MONTH_SIGN}\s?${D}${DAY_SIGN}`, 'gu'), (_, y, m, d) => ` ${y}-${two(m!)}-${two(d!)} `],
  [new RegExp(String.raw`(?<!\d)(${YEAR})\s?[年년]\s?${M}${MONTH_SIGN}`, 'gu'), (_, y, m) => ` ${month(m!)} ${y} `],
  [new RegExp(String.raw`(?<!\d)${M}${MONTH_SIGN}\s?${D}${DAY_SIGN}`, 'gu'), (_, m, d) => ` ${d} ${month(m!)} `],
  [new RegExp(String.raw`(?<!\d)${M}${MONTH_SIGN}`, 'gu'), (_, m) => ` ${month(m!)} `],
  [/(?:第\s?([1-4一二三四])|(?<![前\d])([1-4一二三四]))\s?(?:四半期|季度)|(?<!\d)(?:제\s?)?([1-4])\s?(?:사)?분기/gu, (_, a, b, c) => ` Q${small((a ?? b ?? c)!)} `],
  [/第\s?(\d{1,2})\s?[週周](?![間年])|(?<!\d)(\d{1,2})\s?주차/gu, (_, a, b) => ` week ${a ?? b} `],
  [/(?:(午前|午後|上午|下午|오전|오후)\s?)?(?<!\d)([01]?\d|2[0-4])\s?[時时點点시]\s?([0-5]?\d)\s?[分분]/gu, (_, half, h, m) => ` ${/[後下후]/u.test(half ?? '') && Number(h) < 12 ? Number(h) + 12 : h}:${two(m!)} UTC `],
  // "8h15" and "às 08h15"
  [/(?<![\d.,])([01]?\d|2[0-4])\s?h\s?([0-5]\d)(?![\d\p{L}]|[.,]\d)/giu, (_, h, m) => ` ${h}:${m} UTC `],
  // "for each customer", and nobody counted one
  [/(?<!\d)1\s?(?:か月|ヶ月|カ月|개월|[日人件個社回年月일인건명개회])\s?(?:あたり|当たり|当り|平均|당|평균)/gu, () => ' '],
  // Vietnamese: "31 tháng 12 năm 2026", "tháng 12/2026", "quý 4"
  [new RegExp(String.raw`(?<!\p{L})(?:${D}\s)?(?:tháng|thg)\s${M}(?:\s?[/-]\s?|,?\s(?:năm\s)?)(${YEAR})(?!\d)`, 'giu'), (_, d, m, y) => ` ${d ?? ''} ${month(m!)} ${y} `],
  [new RegExp(String.raw`(?<!\p{L})(?:${D}\s)?(?:tháng|thg)\s${M}(?!\d)`, 'giu'), (_, d, m) => ` ${d ?? ''} ${month(m!)} `],
  [/(?<!\p{L})quý\s([1-4])(?!\d)/giu, (_, quarter) => ` Q${quarter} `],
  // "90ήμερο"
  [/(?<=\d)\s?ήμερο/giu, () => ' ημέρες'],
];
/** A text with its months, days, quarters and times as an English one writes them. Everything else stays as it is. */
export function timesInEnglish(text: string): string {
  if (!/[^\u0000-\u00ff]|\p{L}{3}/u.test(text)) return text;
  let out = text;
  for (const [pattern, write] of IN_NUMBERS) out = out.replace(pattern, (...found) => write(...(found as string[])));
  const english = (...found: unknown[]): string => ENGLISH[found.slice(1, 25).findIndex((name) => typeof name === 'string' && name !== '') % 12]!;
  // one group for each month, and for the short ones two
  return out.replace(SHORTENED, english).replace(A_MONTH, (...found) => english(...found.slice(0, 13)));
}
/** From one day until another one, between two days of a month. */
export const UNTIL = any('по до do ile til till έως ως μέχρι עד sampai hingga đến إلى حتى a fino_al até_o? hasta_el tot_en_met t/m asti', oneForm('से'));
/** A quarter with its number in front, and with the number behind it. */
export const QUARTER = any(String.raw`kwartaal kvartal\p{L}* квартал\p{L}* kwarta\p{L}* čtvrtlet\p{L}* štvrťrok\p{L}* çeyre\p{L}* negyedév\p{L}* trimestr\p{L}* τρ[ιί]μ[ηή]ν\p{L}* vuosineljänne\p{L}* neljänne\p{L}* kuartal triwulan`, oneForm('तिमाही'));
export const ORDINAL = String.raw`(?:\.|o|a|e|η|ης|ο|-?(?:й|го|ый|ій|му|м))`;

// ── numbers ─────────────────────────────────────────────────────────────────

/** Behind digits: a thousand, a million and a thousand millions. */
export const THOUSANDS = any('de_mii хиляд\\p{L}+ хил\\.? tisíca tn rb тыс\\.? тысяч[аиу]? тис\\.? тисяч[аіу]? tys\\.? tysi(?:ąc[ea]?|ęcy) tis\\.? tisíc[eů]? tusen tusind bin ezer tuhatta tuhat χιλ\\.? χιλιάδες mii nghìn ngàn ribu אלף אלפים');
export const MILLIONS = any('de_milioane милион\\p{L}* εκ\\. tr млн\\.? миллион(?:а|ов)? мільйон(?:а|ів|и)? mln\\.? milion(?:a|y|ów|ů|ům|u|i|e)? milión(?:a|y|ov)? milioane milyon miljon(?:er)? mnkr millioner mi(?=\\s+de\\b|\\s*(?:[.,;:)]|$)) milj\\.? miljoona[an]? millió(?:\\p{L}{0,3}) εκατ\\.? εκατομμύρι[αο] מיליון triệu juta jt');
export const BILLIONS = any('mil_millones mil_milh(?:ão|ões) mila_milioni de_miliarde mds?\\.? bi милиард\\p{L}* млрд\\.? миллиард(?:а|ов)? мільярд(?:а|ів|и)? mld\\.? miliard(?:a|y|ów|ů|u|e)? miliarde milyar miljard(?:er)? mia\\.? milliarder miljardi[ae]? milliárd(?:\\p{L}{0,3}) δισ\\.? δισεκατομμύρι[αο] מיליארד tỷ tỉ miliar');
export const PERCENT = any('per_cento por_cento процент\\p{L}* відсот\\p{L}* procent\\p{L}* proc\\.? prosent\\p{L}* prosentti\\p{L}* százalék\\p{L}* la_sută τοις_εκατό אחוז(?:ים)? phần_trăm persen [بف]ي?_?ال(?:مئة|مائة|مية)', oneForm('प्रतिशत फीसदी'), 'パーセント ポイント 퍼센트\\p{L}* 프로');
/** In front of digits: a share. */
export const PERCENT_BEFORE = /(?:(?<!\p{L})yüzde\s?|百分之\s?|(?<!\d\s?)%)$/iu;

/** In front of digits: "about", "more than" and "less than". The article behind it belongs to it. */
const NEAR = any(
  'autour_de de_l[\'’]ordre_de à_peu_près quelque approch\\p{L}+ avoisin\\p{L}+ aproximadamente alrededor_de en_torno_a acerc\\p{L}+_a roz\\p{L}+ intorno_a[il]? attorno_a[il]? approssimativamente sfior\\p{L}+ vicin[oaie]_a[il]? cerca_de em_torno_de por_volta_de perto_d[eo]s? rond tegen nagenoeg circa cirka ca\\.?',
  'около примерно приблизительно порядка близько приблизно орієнтовно около około ok\\. blisk\\p{L}+ asi přibližně zhruba kolem cca\\.? blíž\\p{L}+ yaklaşık ungefär omkring runt omtrent rundt noin melkein',
  'körülbelül kb\\.? mintegy nagyjából aproximativ în_jur_de cam περίπου γύρω_στ\\p{L}* בערך בסביבות קרוב_ל-? khoảng xấp_xỉ sekitar kira-kira حوالي نحو تقريبا قرابة', oneForm('लगभग करीब तकरीबन'));
const MORE = any(
  'более_чем_на больше_чем_на länger_als dłużej_niż déle_než lewat quá lenger_enn längre_än',
  'superior_a por_encima_de supera\\p{L}* dépass\\p{L}+ oltre più_di sopra_i? superato_i? mais_de acima_de ultrapass\\p{L}+ meer_dan boven более больше свыше превы\\p{L}+ понад більше перевищ\\p{L}+ ponad powyżej więcej_niż przekroczy\\p{L}* více_než přes přesáh\\p{L}* över mer_än drygt mere_end godt mer_enn drøyt yli reilut? runsaat?',
  'több_mint peste mai_mult_de πάνω_από περισσότερ\\p{L}+_από άνω_των μεγαλύτερ\\p{L}+_από ξεπέρασ\\p{L}* άγγι\\p{L}* יותר_מ-? מעל למעלה_מ-? hơn trên vượt lebih_dari di_atas أكثر_من تجاوز\\p{L}* فوق');
const LESS = any('почти майже prawie niemal téměř skoro neredeyse nästan næsten nesten lähes melkein közel majdnem csaknem aproape σχεδόν κοντά_στ\\p{L}* כמעט gần hampir mendekati قرابة', 'inferior_a meno_di quasi sotto_i? quase abaixo_de minder_dan net_geen onder менее меньше до менше poniżej mniej_niż niespełna méně_než pod mindre_än under knappt mindre_end knap mindre_enn alle vajaat? kevesebb_mint sub κάτω_από λιγότερ\\p{L}+_από פחות_מ-? dưới chưa_đến kurang_dari di_bawah أقل_من');
/** Between the word and the number: "ai 3 milioni", "κοντά στα 3 εκατ.", "blízko k 3 mil." */
const ARTICLE = String.raw`(?:\s(?:les|los|las|ai|i|gli|os|aos|de|a|la|il|el|τα|τις|τους|k|do|på|at|av))?`;
const MONEY = String.raw`\s*(?:\p{Sc}|[A-Z]{3}\s|R\$|EUR\s)?\s*[+−-]?`;
const behindWord = (words: string, east: string): RegExp => new RegExp(String.raw`(?:(?<!\p{L})${words}${ARTICLE}|${east})${MONEY}$`, 'iu');
export const NEAR_BEFORE = behindWord(NEAR, '(?<!\\p{L})כ-?|約|约|およそ|おおよそ|大约|大概|약|대략');
export const MORE_BEFORE = behindWord(MORE, '超过|超過|逾|高于|多于');
export const LESS_BEFORE = behindWord(LESS, '不到|不足|低于|少于|未满|ほぼ|将近|接近|(?<![直最])近|거의');
/** What East Asian texts write behind the number and what is counted: "300万円以上", "300만 명 이상". */
const COUNTED = String.raw`^\s?(?:ユーロ|ドル|유로|달러|欧元|美元|[\p{Script=Han}\p{Script=Hangul}]{0,2}?)\s?`;
export const MORE_BEHIND = new RegExp(String.raw`${COUNTED}(?:以上|超|を超|を上回|余り|多|이상|[이가을를]?\s?넘)|^\s?\p{L}+[dt][ea]n\s(?:fazla|uzun|çok)|^\s?[\p{L}\p{M}]+\s(?:से\s)?(?:अधिक|ज्यादा|ज़्यादा)`, 'u');
export const LESS_BEHIND = new RegExp(String.raw`${COUNTED}(?:以下|未満|弱|を下回|이하|미만|[이가]?\s?안\s?[되돼])`, 'u');

// ── what is no number of an answer ──────────────────────────────────────────

/** "The last 90 days", with the word in front of the number, behind it, or behind the days. */
const LAST = any('for since seit depuis desde_hace hace há da sinds ultim[iae] scors[iae] passat[iae] últim[oa]s passad[oa]s laatste afgelopen voorbije senaste sista seneste sidste siste viimeis\\p{L}+ последни\\p{L}+ прошедши\\p{L}+ останн\\p{L}+ минул\\p{L}+ ostatni\\p{L}* posledn\\p{L}+ uplynul\\p{L}+ son elmúlt utolsó utóbbi ultimele ultimii τελευταί\\p{L}+ trong trong_vòng آخر', oneForm('पिछले गत बीते'));
export const LAST_BEFORE = new RegExp(String.raw`(?:(?<!\p{L})${LAST}|過去|直近の?|最近|过去|过往|近|지난|최근|과거)\s?$`, 'iu');
const DAYS = any(
  'giorni settimane mesi trimestri anni dias semanas meses trimestres anos dagen weken maanden kwartalen jaar jaren dag(?:ar|arna|e|ene|er)? veckor(?:na)? uger(?:ne)? uker? månader(?:na)? måneder(?:ne)? år(?:en|ene)? päivä\\p{L}* viiko\\p{L}* kuukau\\p{L}* vuo\\p{L}*',
  'дн(?:ей|я|і|ів) день недел\\p{L}+ тижн\\p{L}+ месяц\\p{L}* місяц\\p{L}* лет год\\p{L}* рок\\p{L}+ dni(?:ach|ami|a)? dn[íuy](?:ch|mi)? tygodni\\p{L}* týdn\\p{L}+ miesi\\p{L}+ měsíc\\p{L}* lat(?:ach)? let(?:ech)? rok\\p{L}* gün\\p{L}* hafta\\p{L}* ay(?:da|ın|lık)? yıl\\p{L}* nap\\p{L}* hét\\p{L}* hónap\\p{L}* év\\p{L}*',
  '(?:de_)?zile (?:de_)?săptămâni luni (?:de_)?ani (?:η)?μέρες ημέρες ημερών εβδομάδες μήνες χρόνια έτη יום ימים שבועות חודשים שנים ngày tuần tháng năm hari minggu bulan tahun يوم\\p{L}* أيام أسابيع أشهر شهر\\p{L}* سنوات', oneForm('दिन दिनों सप्ताह हफ्ते हफ्तों महीने महीनों साल सालों'));
export const DAYS_BEHIND = new RegExp(String.raw`^(?:\s(?:полных\s|full\s)?${DAYS}(?![\p{L}])|\s?(?:日間?|天|週間?|周|个?月|[かヶカケ]月間?|年間?|일간?|주간?|개월간?|년간?))`, 'iu');
/** "Les 90 derniers jours", "90 ngày qua": number, days and "last" in one. */
export const LAST_DAYS_BEHIND = new RegExp(String.raw`^\s?(?:derni(?:er|ère)s?\s(?:jours|semaines|mois|années|ans)|(?:ngày|tuần|tháng|năm)\s(?:qua|gần|vừa)|(?:hari|minggu|bulan|tahun)\s(?:terakhir|belakangan)|ה?(?:ימים|שבועות|חודשים|שנים)\sה?אחרונ|(?:يوم\p{L}*|أيام|أسابيع|أشهر|شهر\p{L}*|سنوات)\s(?:الماضية|الأخيرة|الماضي|الأخير))`, 'iu');

/** What is counted of the work: "in 2 ways, in 2 tables of one system". */
const OTHER = any('differenti divers[ie] différentes? distint[oa]s diferentes verschillende olika forskellige forskjellige eri farklı ayrı διαφορετικ\\p{L}+ разны\\p{L}+ различны\\p{L}+ різни\\p{L}+ różn\\p{L}+ různ\\p{L}+ különböző diferite');
const WORK = any(
  'mod[oi] metod[oi] sistem[ai] tabell[ae] font[ei] database passagg[io]+ significat[oi] domand[ae] rispost[ae] motiv[oi] part[ei] colonn[ae] grafic[oi] not[ae] calcol[oi] méthodes? manières? systèmes? bases?_de_données définitions? calculs? requêtes? parties colonnes graphiques?',
  'modos? formas? maneras? maneiras? métodos? sistemas? tabelas? bases?_de_da[td]os bancos?_de_dados significados? definiciones definições preguntas? perguntas? cálculos? consultas? partes? columnas? colunas? fontes? vías? passos? motivos? manieren methoden? methodes systeem systemen tabel(?:len)? bron(?:nen)? stap(?:pen)? vragen antwoorden redenen kolommen berekeningen',
  'sätt måter? måder? metod(?:er)? system(?:er|et)? tabell(?:er)? tabel(?:ler)? källor kilder steg trin databas(?:er)? tapa\\p{L}* tava\\p{L}* järjestelm\\p{L}* taulu\\p{L}* läh(?:de|te)\\p{L}* menetelm\\p{L}* mód\\p{L}* rendszer\\p{L}* tábl\\p{L}* forrás\\p{L}* lépés\\p{L}* moduri metode sistem\\p{L}* tabel\\p{L}* surse',
  'способ\\p{L}* метод\\p{L}* систем\\p{L}* таблиц\\p{L}* источник\\p{L}* джерел\\p{L}* баз\\p{L}* шаг\\p{L}* крок\\p{L}* spos[oó]b\\p{L}* metod\\p{L}* system\\p{L}* tablic\\p{L}* źród\\p{L}* baz\\p{L}* krok\\p{L}* způsob\\p{L}* spôsob\\p{L}* systém\\p{L}* tabul\\p{L}* zdroj\\p{L}* databáz\\p{L}*',
  'yol\\p{L}* yöntem\\p{L}* şekil\\p{L}* tablo\\p{L}* kayna\\p{L}* veritaban\\p{L}* adım\\p{L}* τρόπο\\p{L}* μ[εέ]θ[οό]δο\\p{L}* σ[υύ]στ[ηή]μ\\p{L}* π[ιί]ν[αά]κ\\p{L}* πηγ\\p{L}* βάσ\\p{L}* דרכים שיטות מערכות מערכת טבלאות מקורות cách bảng hệ_thống nguồn phương_pháp bước cara langkah sumber basis_data طرق جداول أنظمة مصادر',
  oneForm('तरीक\\S* तालिका\\S* टेबल\\S* सिस्टम\\S* स्रोत\\S* प्रणाली\\S*'));
export const WORK_WORDS = String.raw`(?:${OTHER}\s)?${WORK}`;
/** "2つの方法", "2가지 방식", "两种方式", and "1位", which is a place. */
export const EAST_WORK_BEHIND = /^\s?(?:(?:つの|種類の|通りの|個の|か所の|가지|개의?|곳의?|[种種個个张張项項条條])\s?)?(?:異なる|別の|不同的?|다른|서로\s?다른)?\s?(?:方法|やり方|数え方|計算|集計|ソース|システム|データベース|データ|テーブル|表|意味|定義|理由|部分|列|グラフ|カード|注意|ステップ|手順|質問|통?방법|방식|소스|출처|시스템|데이터베이스|테이블|표|의미|정의|이유|단계|항목|카드|차트|열|질문|来源|系统|数据库|数据源|含义|定义|步骤|原因|图表|卡片|方式|口径|数据表)|^\s?(?:通り(?!の[^方])|つとも|位|番目|위|번째)/u;
