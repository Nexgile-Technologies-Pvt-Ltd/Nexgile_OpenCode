/**
 * Where a telephone is, by the first digits of its number, and which clocks hang on the walls there (docs/agents/night-rest.md#whose-clock). Nobody is asked for
 * it: a number says its country, and where somebody is at this moment, no system knows.
 *
 * Of a country with several clocks the table names the one of most people first, and then those that lie furthest to the west and to the east: what is right by
 * these is right by all between them. Islands and places with fewer than some ten thousand people are left out, because a rule for them would
 * take hours away from everybody else. `__tests__/places.test.ts` holds the table against the list of time zones that this program brings along.
 */

/** `country`: by ISO 3166, for its public holidays. */
export interface PhonePlace {
  country: string
  zones: readonly [string, ...string[]]
}

const PLACES = `
1 US America/New_York America/Los_Angeles
1907 US America/Anchorage
1808 US Pacific/Honolulu
1787 PR America/Puerto_Rico
1939 PR America/Puerto_Rico
1340 VI America/St_Thomas
1670 MP Pacific/Saipan
1671 GU Pacific/Guam
1684 AS Pacific/Pago_Pago
1709 CA America/St_Johns
1879 CA America/St_Johns
1242 BS America/Nassau
1246 BB America/Barbados
1264 AI America/Anguilla
1268 AG America/Antigua
1284 VG America/Tortola
1345 KY America/Cayman
1441 BM Atlantic/Bermuda
1473 GD America/Grenada
1649 TC America/Grand_Turk
1658 JM America/Jamaica
1664 MS America/Montserrat
1721 SX America/Lower_Princes
1758 LC America/St_Lucia
1767 DM America/Dominica
1784 VC America/St_Vincent
1809 DO America/Santo_Domingo
1829 DO America/Santo_Domingo
1849 DO America/Santo_Domingo
1868 TT America/Port_of_Spain
1869 KN America/St_Kitts
1876 JM America/Jamaica
20 EG Africa/Cairo
211 SS Africa/Juba
212 MA Africa/Casablanca
213 DZ Africa/Algiers
216 TN Africa/Tunis
218 LY Africa/Tripoli
220 GM Africa/Banjul
221 SN Africa/Dakar
222 MR Africa/Nouakchott
223 ML Africa/Bamako
224 GN Africa/Conakry
225 CI Africa/Abidjan
226 BF Africa/Ouagadougou
227 NE Africa/Niamey
228 TG Africa/Lome
229 BJ Africa/Porto-Novo
230 MU Indian/Mauritius
231 LR Africa/Monrovia
232 SL Africa/Freetown
233 GH Africa/Accra
234 NG Africa/Lagos
235 TD Africa/Ndjamena
236 CF Africa/Bangui
237 CM Africa/Douala
238 CV Atlantic/Cape_Verde
239 ST Africa/Sao_Tome
240 GQ Africa/Malabo
241 GA Africa/Libreville
242 CG Africa/Brazzaville
243 CD Africa/Kinshasa Africa/Lubumbashi
244 AO Africa/Luanda
245 GW Africa/Bissau
248 SC Indian/Mahe
249 SD Africa/Khartoum
250 RW Africa/Kigali
251 ET Africa/Addis_Ababa
252 SO Africa/Mogadishu
253 DJ Africa/Djibouti
254 KE Africa/Nairobi
255 TZ Africa/Dar_es_Salaam
256 UG Africa/Kampala
257 BI Africa/Bujumbura
258 MZ Africa/Maputo
260 ZM Africa/Lusaka
261 MG Indian/Antananarivo
262 RE Indian/Reunion Indian/Mayotte
263 ZW Africa/Harare
264 NA Africa/Windhoek
265 MW Africa/Blantyre
266 LS Africa/Maseru
267 BW Africa/Gaborone
268 SZ Africa/Mbabane
269 KM Indian/Comoro
27 ZA Africa/Johannesburg
291 ER Africa/Asmara
297 AW America/Aruba
298 FO Atlantic/Faroe
299 GL America/Nuuk
30 GR Europe/Athens
31 NL Europe/Amsterdam
32 BE Europe/Brussels
33 FR Europe/Paris
34 ES Europe/Madrid Atlantic/Canary
350 GI Europe/Gibraltar
351 PT Europe/Lisbon Atlantic/Azores
352 LU Europe/Luxembourg
353 IE Europe/Dublin
354 IS Atlantic/Reykjavik
355 AL Europe/Tirane
356 MT Europe/Malta
357 CY Asia/Nicosia
358 FI Europe/Helsinki
359 BG Europe/Sofia
36 HU Europe/Budapest
370 LT Europe/Vilnius
371 LV Europe/Riga
372 EE Europe/Tallinn
373 MD Europe/Chisinau
374 AM Asia/Yerevan
375 BY Europe/Minsk
376 AD Europe/Andorra
377 MC Europe/Monaco
378 SM Europe/San_Marino
380 UA Europe/Kiev
381 RS Europe/Belgrade
382 ME Europe/Podgorica
383 XK Europe/Belgrade
385 HR Europe/Zagreb
386 SI Europe/Ljubljana
387 BA Europe/Sarajevo
389 MK Europe/Skopje
39 IT Europe/Rome
40 RO Europe/Bucharest
41 CH Europe/Zurich
420 CZ Europe/Prague
421 SK Europe/Bratislava
423 LI Europe/Vaduz
43 AT Europe/Vienna
44 GB Europe/London
45 DK Europe/Copenhagen
46 SE Europe/Stockholm
47 NO Europe/Oslo
48 PL Europe/Warsaw
49 DE Europe/Berlin
500 FK Atlantic/Stanley
501 BZ America/Belize
502 GT America/Guatemala
503 SV America/El_Salvador
504 HN America/Tegucigalpa
505 NI America/Managua
506 CR America/Costa_Rica
507 PA America/Panama
508 PM America/Miquelon
509 HT America/Port-au-Prince
51 PE America/Lima
52 MX America/Mexico_City America/Tijuana America/Cancun
53 CU America/Havana
54 AR America/Argentina/Buenos_Aires
55 BR America/Sao_Paulo America/Rio_Branco
56 CL America/Santiago America/Punta_Arenas
57 CO America/Bogota
58 VE America/Caracas
590 GP America/Guadeloupe
591 BO America/La_Paz
592 GY America/Guyana
593 EC America/Guayaquil
594 GF America/Cayenne
595 PY America/Asuncion
596 MQ America/Martinique
597 SR America/Paramaribo
598 UY America/Montevideo
599 CW America/Curacao
60 MY Asia/Kuala_Lumpur
61 AU Australia/Sydney Australia/Perth
62 ID Asia/Jakarta Asia/Jayapura
63 PH Asia/Manila
64 NZ Pacific/Auckland
65 SG Asia/Singapore
66 TH Asia/Bangkok
670 TL Asia/Dili
672 NF Pacific/Norfolk
673 BN Asia/Brunei
674 NR Pacific/Nauru
675 PG Pacific/Port_Moresby Pacific/Bougainville
676 TO Pacific/Tongatapu
677 SB Pacific/Guadalcanal
678 VU Pacific/Efate
679 FJ Pacific/Fiji
680 PW Pacific/Palau
681 WF Pacific/Wallis
682 CK Pacific/Rarotonga
683 NU Pacific/Niue
685 WS Pacific/Apia
686 KI Pacific/Tarawa
687 NC Pacific/Noumea
688 TV Pacific/Funafuti
689 PF Pacific/Tahiti
690 TK Pacific/Fakaofo
691 FM Pacific/Ponape Pacific/Truk
692 MH Pacific/Majuro
7 RU Europe/Moscow Europe/Kaliningrad Asia/Kamchatka
76 KZ Asia/Almaty
77 KZ Asia/Almaty
81 JP Asia/Tokyo
82 KR Asia/Seoul
84 VN Asia/Saigon
850 KP Asia/Pyongyang
852 HK Asia/Hong_Kong
853 MO Asia/Macau
855 KH Asia/Phnom_Penh
856 LA Asia/Vientiane
86 CN Asia/Shanghai
880 BD Asia/Dhaka
886 TW Asia/Taipei
90 TR Europe/Istanbul
91 IN Asia/Calcutta
92 PK Asia/Karachi
93 AF Asia/Kabul
94 LK Asia/Colombo
95 MM Asia/Rangoon
960 MV Indian/Maldives
961 LB Asia/Beirut
962 JO Asia/Amman
963 SY Asia/Damascus
964 IQ Asia/Baghdad
965 KW Asia/Kuwait
966 SA Asia/Riyadh
967 YE Asia/Aden
968 OM Asia/Muscat
970 PS Asia/Gaza
971 AE Asia/Dubai
972 IL Asia/Jerusalem
973 BH Asia/Bahrain
974 QA Asia/Qatar
975 BT Asia/Thimphu
976 MN Asia/Ulaanbaatar Asia/Hovd
977 NP Asia/Katmandu
98 IR Asia/Tehran
992 TJ Asia/Dushanbe
993 TM Asia/Ashgabat
994 AZ Asia/Baku
995 GE Asia/Tbilisi
996 KG Asia/Bishkek
998 UZ Asia/Tashkent
`
/**
 * The area codes of Canada, which shares its first digit with the United States. People keep their number when they move, so each of them counts for all of the
 * country, as it does over there. Newfoundland has a clock of its own, half an hour ahead, and a code of its own in the table.
 */
const CANADA = '204 226 236 249 250 257 263 289 306 343 354 365 367 368 382 403 416 418 428 431 437 438 450 468 474 506 514 519 548 579 581 584 587 604 613 639 647 672 683 705 742 753 778 780 782 807 819 825 867 873 902 905 942'
const OF_CANADA: PhonePlace = { country: 'CA', zones: ['America/Toronto', 'America/Vancouver', 'America/Halifax'] }

const BY_DIGITS: ReadonlyMap<string, PhonePlace> = new Map([
  ...CANADA.split(' ').map((code) => [`1${code}`, OF_CANADA] as const),
  ...PLACES.trim().split('\n').map((line) => {
    const [digits, country, first, ...more] = line.split(' ') as [string, string, string, ...string[]]
    return [digits, { country, zones: [first, ...more] }] as const
  }),
])
const LONGEST = Math.max(...[...BY_DIGITS.keys()].map((digits) => digits.length))

/** `digits`: the whole number with its country, without the `+`. Null: a number of no country, such as one of a satellite, or none that is given out. */
export function placeOfPhone(digits: string): PhonePlace | null {
  for (let length = LONGEST; length > 0; length--) {
    const place = BY_DIGITS.get(digits.slice(0, length))
    if (place) return place
  }
  return null
}

/** For the test of this table. */
export const allPlaces = (): ReadonlyMap<string, PhonePlace> => BY_DIGITS
