/**
 * What a telephone number says about itself (docs/agents/telephone-numbers.md): in which country it is, whether a mobile telephone or a landline rings, and
 * whether it costs more than an ordinary call to ring it. Nobody is asked for it. It is read from the first digits, as the offices write them down that give the
 * numbers out. Where they say nothing for sure, this says nothing.
 */
import { phoneOf } from '../other-writings/index.ts'

/** ISO 3166, and the digits behind the `+`. `night-rest/places.ts` of the Runtime has the same countries with their clocks. */
const COUNTRIES = `
AD:376 AE:971 AF:93 AG:1268 AI:1264 AL:355 AM:374 AO:244 AR:54 AS:1684 AT:43 AU:61 AW:297 AZ:994 BA:387 BB:1246 BD:880 BE:32 BF:226 BG:359 BH:973
BI:257 BJ:229 BM:1441 BN:673 BO:591 BR:55 BS:1242 BT:975 BW:267 BY:375 BZ:501 CA:1709,1879 CD:243 CF:236 CG:242 CH:41 CI:225 CK:682 CL:56 CM:237 CN:86
CO:57 CR:506 CU:53 CV:238 CW:599 CY:357 CZ:420 DE:49 DJ:253 DK:45 DM:1767 DO:1809,1829,1849 DZ:213 EC:593 EE:372 EG:20 ER:291 ES:34 ET:251 FI:358
FJ:679 FK:500 FM:691 FO:298 FR:33 GA:241 GB:44 GD:1473 GE:995 GF:594 GH:233 GI:350 GL:299 GM:220 GN:224 GP:590 GQ:240 GR:30 GT:502 GU:1671 GW:245
GY:592 HK:852 HN:504 HR:385 HT:509 HU:36 ID:62 IE:353 IL:972 IN:91 IQ:964 IR:98 IS:354 IT:39 JM:1658,1876 JO:962 JP:81 KE:254 KG:996 KH:855 KI:686
KM:269 KN:1869 KP:850 KR:82 KW:965 KY:1345 KZ:76,77 LA:856 LB:961 LC:1758 LI:423 LK:94 LR:231 LS:266 LT:370 LU:352 LV:371 LY:218 MA:212 MC:377 MD:373
ME:382 MG:261 MH:692 MK:389 ML:223 MM:95 MN:976 MO:853 MP:1670 MQ:596 MR:222 MS:1664 MT:356 MU:230 MV:960 MW:265 MX:52 MY:60 MZ:258 NA:264 NC:687
NE:227 NF:672 NG:234 NI:505 NL:31 NO:47 NP:977 NR:674 NU:683 NZ:64 OM:968 PA:507 PE:51 PF:689 PG:675 PH:63 PK:92 PL:48 PM:508 PR:1787,1939 PS:970
PT:351 PW:680 PY:595 QA:974 RE:262 RO:40 RS:381 RU:7 RW:250 SA:966 SB:677 SC:248 SD:249 SE:46 SG:65 SI:386 SK:421 SL:232 SM:378 SN:221 SO:252 SR:597
SS:211 ST:239 SV:503 SX:1721 SY:963 SZ:268 TC:1649 TD:235 TG:228 TH:66 TJ:992 TK:690 TL:670 TM:993 TN:216 TO:676 TR:90 TT:1868 TV:688 TW:886 TZ:255
UA:380 UG:256 US:1,1907,1808 UY:598 UZ:998 VC:1784 VE:58 VG:1284 VI:1340 VN:84 VU:678 WF:681 WS:685 XK:383 YE:967 ZA:27 ZM:260 ZW:263
`
/** Canada shares its first digit with the United States. */
const CANADA = '204 226 236 249 250 257 263 289 306 343 354 365 367 368 382 403 416 418 428 431 437 438 450 468 474 506 514 519 548 579 581 584 587 604 613 639 647 672 683 705 742 753 778 780 782 807 819 825 867 873 902 905 942'

export type PhoneKind = 'mobile' | 'landline' | 'costly' | 'satellite'
export interface AboutPhone {
  /** By ISO 3166. Null: it belongs to no country, such as a satellite. */
  country: string | null
  /** Null: nobody can tell, such as for the United States, where both begin alike. */
  kind: PhoneKind | null
}

/** Behind the country, without the zero in front. What nobody knows for sure is left out, so that nobody is asked for nothing. */
const PLANS: Readonly<Record<string, { mobile?: string; landline?: string; costly?: string }>> = {
  AT: { costly: '8(?:10|2[018]|[69][2-68])|9(?:0[01]|3[019])', mobile: '6(?:5[0-3579]|6[013-9]|[7-9])', landline: '[1-357]|4|6' },
  AU: { costly: '190', mobile: '4', landline: '[2378]' },
  BE: { costly: '90|70', mobile: '4[5-9]', landline: '[1-35-7]|4[23]|8[1-79]|9[2-4]' },
  BG: { costly: '90', mobile: '8[7-9]|9[89]', landline: '[2367]' },
  BR: { costly: '[59]00' },
  CH: { costly: '90[016]', mobile: '7[5-9]|6[89]', landline: '[2-5]|6[12]|[7-9]1' },
  CY: { costly: '90', mobile: '9[14-79]', landline: '2' },
  CZ: { costly: '9(?:0|76)', mobile: '60|7[0-379]', landline: '[2-5]' },
  DE: { costly: '900|13[78]|180|19|10', mobile: '1(?:5|6[023]|7)', landline: '[3-6]|2|7[1-9]|70[2-8]|8[1-9]|80[2-9]|9[1-9]|90[1-9]' },
  DK: { costly: '90' },
  EE: { costly: '900|40', mobile: '5|8[1-4]', landline: '[367]|4[3-8]' },
  ES: { costly: '80[367]|90[1257]', mobile: '6|7[1-4]', landline: '8[1-8]|9[1-8]' },
  FI: { costly: '[67]00', mobile: '4|50', landline: '1[3-9]|[2358][1-8]|6[1-8]|9[1-8]' },
  FR: { costly: '8(?:1|2|36|9)', mobile: '[67]', landline: '[1-59]' },
  GB: { costly: '8[47]|9|70', mobile: '7[1-57-9]', landline: '[123]' },
  GR: { costly: '90[19]', mobile: '69', landline: '2' },
  HR: { costly: '6[01459]', mobile: '9', landline: '[1-5]' },
  HU: { costly: '9[01]', mobile: '[257]0|3[01]', landline: '1|[2-9][2-9]' },
  IE: { costly: '15\\d{8}$|18[59]0', mobile: '8[235-9]', landline: '1|[2-6]|7[14]|9' },
  // the zero of a landline belongs to the number there, so a number without one is none
  IT: { costly: '89|1(?:44|6[346])|84', mobile: '3', landline: '0' },
  JP: { costly: '990|570', mobile: '[789]0' },
  LI: { costly: '90', mobile: '[67]', landline: '[23]' },
  LT: { costly: '9(?:0|10)', mobile: '6', landline: '[345]' },
  LU: { costly: '90[015]', mobile: '6', landline: '[3-57]|2[2-9]|8[13-9]|9[2-579]' },
  LV: { costly: '90', mobile: '2', landline: '6' },
  MT: { costly: '5[0-2]', mobile: '[79]', landline: '2' },
  MX: { costly: '900' },
  NL: { costly: '90[069]', mobile: '6[1-58]', landline: '[1-57]' },
  NO: { costly: '82[09]', mobile: '4|9', landline: '[2367]|5[1-7]' },
  NZ: { costly: '90', mobile: '2(?!40)', landline: '[3469]|7[2-9]' },
  PL: { costly: '70[01346-8]', mobile: '45|5[0137]|6[069]|7[2389]|88', landline: '1[2-8]|2[2-69]|3[2-4]|4[1-468]|5[24-689]|6[1-3578]|7[14-7]|8[1-79]|9[145]' },
  PT: { costly: '6(?:0[178]|4[68])|76', mobile: '9', landline: '[23]' },
  RO: { costly: '90', mobile: '7', landline: '[23]' },
  RS: { costly: '90|78', mobile: '6', landline: '[123]' },
  RU: { costly: '80[39]', mobile: '9', landline: '[34]' },
  SE: { costly: '9(?:00|39|44|9)', mobile: '7[02369]', landline: '[13-68]|2[1-9]|90[1-9]|9[1-24-8]|93[0-8]' },
  SI: { costly: '90|89', mobile: '[37][01]|4[013]|51|6[4589]', landline: '[1-357][2-8]|4[24-8]' },
  SK: { costly: '9(?:00|[78])', mobile: '9(?:0[1-9]|[1456])', landline: '[2-5]' },
  TR: { costly: '900|8[89]8', mobile: '5', landline: '[234]' },
  UA: { costly: '900', mobile: '39|50|6[36-8]|7[1-357]|9[1-9]', landline: '[345]|6[1245]' },
  // 976 in front of the last four digits, and those who share the first digit with the United States do the same
  US: { costly: '900|[2-9]\\d{2}976' },
  CA: { costly: '900|[2-9]\\d{2}976' },
}
const PATTERNS = new Map(Object.entries(PLANS).map(([country, kinds]) => [country, (['costly', 'mobile', 'landline'] as const).flatMap((kind) => (kinds[kind] === undefined ? [] : [[kind, new RegExp(`^(?:${kinds[kind]})`)] as const]))]))

/** Numbers of no country. 979 costs by its purpose, and with the others nobody knows what a call costs before the bill is there. */
const NOWHERE: ReadonlyArray<readonly [RegExp, PhoneKind | null]> = [[/^979/, 'costly'], [/^88[23]/, 'costly'], [/^(?:87|881)/, 'satellite'], [/^8[07]8/, null], [/^800/, null]]

const BY_DIGITS: ReadonlyMap<string, string> = new Map([
  ...CANADA.split(' ').map((code) => [`1${code}`, 'CA'] as const),
  ...COUNTRIES.trim().split(/\s+/).flatMap((line) => {
    const [country, digits] = line.split(':') as [string, string]
    return digits.split(',').map((one) => [one, country] as const)
  }),
])
const LONGEST = Math.max(...[...BY_DIGITS.keys()].map((digits) => digits.length))

/** `digits`: the whole number with its country, without the `+`. Null: none that is given out. */
export function aboutPhone(digits: string): AboutPhone | null {
  for (const [begins, kind] of NOWHERE) if (begins.test(digits)) return { country: null, kind }
  for (let length = LONGEST; length > 0; length--) {
    const country = BY_DIGITS.get(digits.slice(0, length))
    if (country === undefined) continue
    // those on islands have a code in front of which the digit of the United States stands, and number themselves like them
    const plan = PATTERNS.get(country) ?? (digits.startsWith('1') ? PATTERNS.get('US') : undefined)
    const inside = digits.slice(codeOf(digits).length)
    return { country, kind: plan?.find(([, pattern]) => pattern.test(inside))?.[0] ?? null }
  }
  return null
}

/** What stands behind the `+`, such as `49`: that of the country, and not of an island that shares it. */
const codeOf = (digits: string): string => phoneOf(`+${digits}`).country!
export const COUNTRIES_WITH_PHONES: ReadonlySet<string> = new Set(BY_DIGITS.values())
/** `49` for DE, and `1` for Canada. Null: no such country. */
export function callingCodeOf(country: string): string | null {
  if (country === 'CA') return '1'
  for (const [digits, one] of BY_DIGITS) if (one === country) return codeOf(digits)
  return null
}

/** What people dial before a number of their own country, where that is not a zero. */
const BEFORE_IT: Readonly<Record<string, RegExp>> = { HU: /^06(?=\d{8,9}$)/, LT: /^[80](?=\d{8}$)/, RU: /^8(?=\d{10}$)/, KZ: /^8(?=\d{10}$)/, IT: /^$/, SM: /^$/, US: /^1(?=\d{10}$)/, CA: /^1(?=\d{10}$)/ }
/** A number as people write it at home, with the country in front: `0171 2345678` in DE is `491712345678`. Null: it is no number there. */
export function atHomeIn(written: string, country: string): string | null {
  const code = callingCodeOf(country)
  const digits = written.replace(/\D/g, '')
  const inside = digits.replace(BEFORE_IT[country] ?? (code === '1' ? BEFORE_IT.US! : /^0/), '')
  return code === null || inside.length < 4 || (inside.startsWith('0') && code !== '39' && code !== '378') || (code === '1' && !/^[2-9]\d{2}[2-9]\d{6}$/.test(inside)) ? null : code + inside
}
