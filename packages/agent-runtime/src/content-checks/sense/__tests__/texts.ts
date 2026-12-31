/**
 * Texts for the test of the check for texts without sense, written by hand. None of them was in the training. The rules of `judge.ts` were written with
 * them at hand, so what the check is worth for texts that nobody has looked at is said by the 5,000 sentences of `real-sentences.txt`.
 */

/** Strange to look at, and somebody means something by each of them. */
export const FINE: Readonly<Record<string, readonly string[]>> = {
  'short answers': [
    'ok', 'ok thx', 'OK', 'Ok.', 'okay danke', 'yes', 'yep', 'y', 'n', 'ja', 'jo', 'jep', 'nö', 'nein danke', 'nope', 'thx', 'thx!!', 'np', 'mfg', 'k', 'kk', 'lg', 'vlg', '?', '??', '...', '!', '+1', ':-)', ';)', '<3', '^^', 'oui', 'non', 'si', 'no', 'ano', 'nie', 'tak', 'da', 'evet', 'hayır',
    'haha', 'hahahaha', 'hihi', 'jajaja', 'хаха', 'lol', 'LOL', 'rofl', 'hmm', 'hmmmm', 'uff', 'puh', 'aha', 'aah', 'pls', 'plz help', 'brb', 'ttyl', 'idk', 'asap', 'ASAP please', 'btw', 'fyi', 'gg', 'n8', 'cu', 'moin', 'servus', 'tach', 'hej', 'hoi', 'ahoj', 'cześć', 'слава', 'спс', 'ок', 'да', 'нет', 'ναι', 'όχι', 'نعم', 'לא', 'はい', 'いいえ', '好的', '谢谢', '네', '👍', '👍👍', '🙏', '😀😀😀', '❤️', '🇩🇪', '55555', 'no no no', 'nein nein nein', 'bye bye',
  ],
  'numbers of articles': [
    'SKU-4711/BX', '4711', '#4711', 'A8F3-99C1', 'sku4711bx', 'XK2F9-LLQ8', 'BX-2210-QZ', 'Nr. 88-1203-XL', 'INV-2026-0042', 'R/2026/001234', 'PO 4500123456', 'EAN 4006381333931', 'ISBN 978-3-16-148410-0', 'DE89 3704 0044 0532 0130 00', '550e8400-e29b-41d4-a716-446655440000', '9f86d081884c7d659a2feaa0c55ad015', 'v2.10.3', '10.0.19045.3803',
    '12kg', '230V/50Hz', '1/2"', 'M8x40', '3,5 mm', '90°', '1.299,00 €', '$1,299.00', '+49 30 1234567', '0800-123-4567', '2026-12-30', '30.12.2026 18:04', '18:04', 'T-1000X', 'R2-D2', 'F-150', 'KX991', 'QF-7721-ZZT', '7QFX3', 'HB9XYZ', 'B-XY 1234', 'WVWZZZ1JZXW000001', 'QWX-99', 'TRX4 PRO', 'GTX 1080 Ti', 'H7', 'LR6 AA', 'S/N 5CD1234XYZ', '1Z999AA10123456784',
  ],
  code: [
    'const a = b => b.map(x => x + 1);', 'for (let i = 0; i < 10; i++) { sum += i }', 'SELECT id, name FROM orders WHERE id = 4711;', 'docker compose up -d', 'git rebase -i HEAD~3', '{"id": 4711, "ok": true}', '^[a-z]+\\d{2,}$', '<div class="a">x</div>', 'print(xs[0])', 'NullPointerException at com.example.Foo.bar(Foo.java:42)', 'def f(x): return x**2', 'if (!ptr) return NULL;', 'x = [i for i in range(10)]',
    'SUM(A1:A20)', '=WENN(A1>0;"ja";"nein")', '=VLOOKUP(A2,Prices!A:B,2,FALSE)', 'chmod 755 run.sh && ./run.sh', '#include <stdio.h>', 'std::vector<int> v;', 'fn main() { println!("hi"); }', 'ls -la | grep xz', 'npm ERR! code ERESOLVE', '/usr/bin/env: python: No such file or directory', 'C:\\Users\\Public\\qxz.dll', 'https://shop.example.test/a/b?x=ksjdhf&y=qwx', 'mia.member+x9@acme.test', '%PATH%', '$HOME/.config/xkb', 'a && !b || c', '\\frac{a}{b}', 'E=mc²', 'x^2+3x-4=0', '0xDEADBEEF', 'rgb(12, 14, 200)', 'e4 e5 Nf3 Nc6 Bb5', 'H2SO4 + 2 NaOH -> Na2SO4 + 2 H2O', 'ACGTTGCAACGTTAGC 4x',
  ],
  'names, also from Wales': [
    'Llanfairpwllgwyngyll', 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch', 'Ynysybwl', 'Ysbyty Ystwyth', 'Cwmystwyth', 'Bwlch-y-Ddwyryd', 'Gwynllyw ap Rhys', 'Angharad Llwyd', 'Pwllheli', 'Ystradgynlais', 'Llanrwst', 'Myfanwy Pryce', 'Rhydwyn Glyndŵr', 'Cwmbrwyno', 'Penrhyndeudraeth', 'Llywelyn', 'Machynlleth', 'Rhosllannerchrugog', 'Betws-y-Coed', 'Ynys Môn',
    'Krzysztof Brzęczyszczykiewicz', 'Szczebrzeszyn', 'Nguyễn Thị Hồng Nhung', 'Hrvoje Štrk', 'Þórður Hjörleifsson', 'Srđan Krstić', 'Ngô', 'Ng', 'Xhevdet Gjylbegaj', 'Zdzisław Wszoła', 'Mbappé', 'Nkrumah', 'Dvořák', 'Čtvrtek', 'Žižka', 'Mkrtchyan', 'Vrchlabí', 'Krk', 'Brno', 'Plzeň', 'Schwyz', 'Kyjiw', 'Bydgoszcz', 'Świnoujście', 'Reykjavík', 'Tbilisi', 'Mtskheta', 'Oaxaca', 'Popocatépetl', 'Tlaquepaque', 'Qinghai', 'Xi’an', 'Hjørring', 'Skjálfandi',
  ],
  'long words and short forms': [
    'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz', 'Donaudampfschifffahrtsgesellschaft', 'Kraftfahrzeughaftpflichtversicherung', 'epäjärjestelmällistyttämättömyydellänsäkäänköhän', 'megszentségteleníthetetlenségeskedéseitekért', 'Çekoslovakyalılaştıramadıklarımızdan mısınız', 'arbeidsongeschiktheidsverzekering', 'realisationsvinstbeskattning', 'strč prst skrz krk', 'zmrzl', 'čtvrthrst', 'bzw. ggf. usw.', 'zzgl. MwSt.', 'Pkw / Lkw', 'GmbH & Co. KG', 'z.B.', 'i.d.R.', 'e.g.', 'etc.', 'WLAN geht nicht', 'VPN', 'HDMI kaputt', 'Strg+Alt+Entf', 'Ctrl+C', 'IT', 'HR',
  ],
  'in a hurry': [
    'wo is mein paket??', 'wann komt das an', 'hab nix bekomen', 'bidde um rückruf', 'ey was soll das', 'where my order at', 'cant login pls hlp', 'pasword frgotten', 'thier is a eror', 'my scren stays blak', 'gehtnicht', 'garnix geht mehr', 'WO BLEIBT MEINE WARE', 'helloooo anyone there', 'pleeeease', 'jaaaa genau', 'nochmal', 'und für Österreich?', 'and for Austria?', 'et pour la Suisse ?', 'y para México?', 'e per la Svizzera?', 'Hallo asdf', 'test', 'Test 1 2 3',
    'My cat walked over the keys asdkjh, sorry. Where is my parcel?', 'GrÃ¼ÃŸe aus MÃ¼nchen, ich brauche bitte meine Rechnung vom Mai', 'Stra?e statt Straße steht auf der Rechnung', 'aaah the screen is black', 'psst, geheim', 'Brrr, die Heizung geht nicht',
  ],
  'tables and what programs pack': [
    '| Article | Price |\n|---|---|\n| SKU-1 | 12.00 |', 'a;b;c\n1;2;3\n4;5;6', 'yes\tno\tyes\nno\tno\tyes\nyes\tyes\tno', 'Name,Qty\nBolt,12\nNut,14', 'SGVsbG8gV29ybGQsIHRoaXMgaXMgYSB0ZXN0IHdpdGggYmFzZTY0', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu1SU1LfVLPHCozMxH2Mo', '+--------+-------+\n| Bolt   | 12.00 |\n+--------+-------+', '1 2 3\n4 5 6\n7 8 9',
  ],
}

/** Nobody means anything by these. */
export const NONSENSE: Readonly<Record<string, readonly string[]>> = {
  'fingers on the keys': [
    'asdkj qwe asdkj qwe', 'asdfg', 'asdf asdf', 'asdf jklö', 'qwertzuiop', 'qwertyuiop', 'jkhsdf kjhsdf kjh', 'fdsfdsfsdf', 'ksjdhfkjshdf', 'öaskdjföalskdjf', 'wqeoiru zxcmnv qwpeoiru', 'lkjlkj lkj lkj', 'xcvb vbnm wrtz plmk', 'sadsadas dsadsa dsad', 'iuhiuhiuh oijoij', 'hjkl hjkl fdsa', 'zxcvzxcv zxcv', 'dhjsak hdjksah djkash djksah dkjsahd', 'lkasjdlk ajsdlkj aslkdj alskjd', 'ASDASD ASDASD', 'GFDGFD HGFHGF', 'tjrn wqpz xvbk rtzs',
    'vnbvnbvnb nbvnbv', 'plökjh gfdsa', 'aösldkfj', 'ksdf8sd7f6 sd8f7s6df', 'ewrwer werwer wer', 'rtzrtzu', 'dfghjkl', 'fghfgh fghfgh', 'oiuoiu poiuz', 'mnbmnb mnbvc', 'jlkjöl kjlökj ölkj', 'hgjhgj hjgjhg', 'cxvxcv xcvxcvxcv', 'wsxedc rfvtgb', 'qayxsw edcvfr', 'poilkjmnb', 'sdlkfj sldkfj wlekrj', 'nmbvcx yxcvbn', 'eirtuer iouert', 'gfhjk, dfghj; sdfg', 'asdfjkl;asdfjkl;', 'jfkdls ajfkdl sajfk', 'kdjfkdjf kdjfkd', 'uzgtfr degtzh', 'xycxyc yxcyxcy', 'bnmbnm,bnm',
    'zutzutzut', 'dsfsdfsd fsd fsdf sdf', 'hfhfhfjd jdjdjfh', 'skdjskdj sldkslkd', 'weqweqwe qweqwe', 'yxcv asdf qwer', 'jklhjklh jklh', 'tzutzu tzutzu rtz', 'lkjhgfdsa', 'mnbvcxy', 'Sdfsdf sdfsdf', 'Hjkhjk jhkjhk.', 'azertyuiop', 'qsdfqsdf qsdf', 'wxcvwxcv', 'фывапролд', 'йцукен фыва олдж', 'ячсмить ьбюячс', 'фывфыв ывапывап', 'апрапр олролр', 'йцуйцу кенкен', 'ηξκλασδφ γηξκ', 'ασδφασδφ', 'شسيبلاتنم', 'ضصثقفغع هخحج', 'שדגכ עיחלך', 'קראטון שדגכ', 'qwşlkş ğüişlk',
  ],
  'letters by chance': [
    'xqzv wjrpd kfgh', 'bvkq xzjw pqmf', 'rtkvp zxqwn blfgd', 'gkxw qpzr vnmtb', 'zkrq wvtx hjpm nqgd', 'pqxjv dkwzb', 'mwqk zjvx trpfb gqhk', 'fxkvq jzwpt', 'vwzkx qjhgp mrtb', 'hqzx kvjw npdf', 'wkxz jqvb', 'dqxw kzvj fpgh tmnb', 'jxqkz wvbp', 'qkzjx vwpfg hdtm', 'czxq vjwk', 'gjqzk xwvpt', 'nvzxq kjwp', 'tqxkz pwjvh', 'bkzxw qvjg', 'lxqzv kwjpt fmgd', 'xkcqd zvwjp', 'qzvkx', 'wxqkj zpvt', 'kvzqx jwpg hbnf',
    'жщцфх ыъэзг', 'щцжк фхзшч', 'ξψφθχ ζγκξ', 'ggkqx hhzzx wwqqv', 'eaiouy aeiuoa ieaoua', 'uiaeuiaeuiae ouieau', 'xhtqkzpwv', 'qwxzkvjp fghtrd', 'zzxqk vvwpj kkqzx', 'RTKVPZX QWNBLFG', 'Xqzvwj Rpdkfgh', 'kzxwqvj bpgm',
  ],
  'the same again and again': [
    'aaaaaaaaaaaaaaaa', 'qqqqqqqwwwwwwweeeeee', 'test test test test test test test test', 'hello hello hello hello hello hello hello', 'bla bla bla bla bla bla bla bla bla', 'sdfsdfsdfsdf', 'abcabcabcabcabc', 'jfjfjfjfjfjf', 'ghjkghjkghjk ghjkghjk', 'asd asd asd asd asd asd', 'dfg dfg dfg dfg dfg dfg', '1111111111111111111', 'ja ja ja ja ja ja ja ja ja ja ja ja', 'eins zwei eins zwei eins zwei eins zwei eins zwei eins zwei', 'lalalalalalalalala', 'xyxyxyxyxyxyxy', 'nonononononononono', 'da da da da da da da da', 'тест тест тест тест тест тест тест', 'ooooooooooooooooooo', 'Hallo Hallo Hallo Hallo Hallo Hallo Hallo Hallo', 'buy buy buy buy buy buy buy buy buy buy', '哈喽哈喽哈喽哈喽哈喽哈喽', 'tick tock tick tock tick tock tick tock tick tock tick tock',
  ],
  'broken letters': [
    'Ã¼Ã¤Ã¶ Ã¼Ã¤', 'Ã¼Ã¤Ã¶ÃŸ', 'Ð¿Ñ€Ð¸Ð²ÐµÑ‚ ÐºÐ°Ðº Ð´ÐµÐ»Ð°', 'ã“ã‚“ã«ã¡ã¯', '����� ���', '��� ������ �����', 'Ø§Ù„Ø³Ù„Ø§Ù… Ø¹Ù„ÙŠÙƒÙ…', 'Î³ÎµÎ¹Î¬ ÏƒÎ¿Ï…', 'ä½ å¥½ï¼Œä¸–ç•Œ', '×©×œ×•×', 'â€œâ€\u009d â€™â€“', 'Ã©Ã¨Ã Ã§', 'Ñ‚ÐµÑÑ‚', 'àª®à¤¸à¥à¤¤à¥‡', 'ðŸ˜€ðŸ˜€ðŸ˜€',
  ],
  'rows of signs': [
    '$%&/()=?§$%', '#+*~#+*~#+*', '.............,,,,,;;;;', '!!!!!!!!!!!!!!!!!!!!', '???????!!!!!!??????', '-----------------', '*#*#*#*#*#*#', '<><><><><><>', '////////////////', '=+=+=+=+=+=', '^^^^°°°°^^^^', '§§§§$$$$%%%%', '@@@@@@@@@@', '_-_-_-_-_-_-', '{}{}[][]{}{}', '|||||||||||',
  ],
  'rows of pictures': [
    '😀😃😄😁😆😅😂🤣😊', '🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉', '👍👎👍👎👍👎👍👎👍👎', '🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯\n🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯', '❤️🧡💛💚💙💜🖤🤍🤎❤️', '🚗 🚕 🚙 🚌 🚎 🏎 🚓 🚑 🚒', '🌍🌎🌏🌐🗺🌋🗻🏕🏖🏜🏝🏞', '😂😂😂😂😂😂😂😂😂😂😂😂😂😂😂😂', '🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍈🍒', '⬛⬜⬛⬜⬛⬜⬛⬜⬛⬜',
  ],
}
