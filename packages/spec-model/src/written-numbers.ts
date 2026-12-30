/**
 * Numbers and times of day as people write them, in digits, so that "三天" and "3 天", "下午两点半" and "14:30", "2 p.m."
 * and "14:00", "1.5 万元" and "15,000 元" are the same number to whatever compares two texts. A Chinese or Japanese
 * numeral counts only where a unit follows it: 统一 and 一般 hold no number. Pure and browser-safe.
 */
import { spelledInDigits } from './spelled-numbers.ts';

const DIGITS: ReadonlyMap<string, number> = new Map([...'零一二三四五六七八九'].map((c, i): [string, number] => [c, i]).concat([['〇', 0], ['两', 2], ['兩', 2]]));
const TENS: ReadonlyMap<string, number> = new Map([['十', 10], ['百', 100], ['千', 1000]]);
const LARGE: ReadonlyMap<string, number> = new Map([['万', 1e4], ['萬', 1e4], ['亿', 1e8], ['億', 1e8]]);

/** A whole one: it is not looked for again from its second sign on. */
const NUMERAL = '(?<![零〇一二两兩三四五六七八九十百千万萬亿億])[零〇一二两兩三四五六七八九十百千万萬亿億]+';
const COUNTED =
  '(?:个|個|位|名|人|件|条|條|张|張|次|天|日|号|號|周|週|月|年|季度|小时|小時|時間|分钟|分鐘|秒|毫秒|元|块|塊|圆|円|角|倍|级|級|页|頁|行|种|種|项|項|份|台|单|單|笔|筆|家|步|轮|輪|段|遍|工作日|自然日|营业日|營業日)';

/** `三十五`, `两百零三`, `一万二千` as a number; null when the characters make none (`十百`). */
function numeral(written: string): number | null {
  if (![...written].some((c) => TENS.has(c) || LARGE.has(c))) return Number([...written].map((c) => DIGITS.get(c)).join(''));
  let sum = 0;
  let part = 0;
  let digit: number | null = null;
  for (const c of written) {
    const [ten, large] = [TENS.get(c), LARGE.get(c)];
    if (ten !== undefined) {
      part += (digit ?? 1) * ten;
      digit = null;
    } else if (large !== undefined) {
      sum += (part + (digit ?? 0) || 1) * large;
      part = 0;
      digit = null;
    } else digit = DIGITS.get(c)!;
  }
  const value = sum + part + (digit ?? 0);
  return Number.isSafeInteger(value) ? value : null;
}

const oneNumber = (written: string): number | null => (/^\d/.test(written) ? Number(written) : numeral(written));

const EARLY = '早上|上午|凌晨|清晨|早晨|午前';
const LATE = '下午|晚上|傍晚|中午|午後|夜里|夜裡';
const CLOCK = new RegExp(`(?:(${EARLY})|(${LATE})|(?<!\\s))\\s*(\\d{1,2}|${NUMERAL})\\s*(?:点|點|時(?<=(?:午前|午後)\\s*(?:\\d{1,2}|${NUMERAL})\\s*時))(?:(半)|\\s*(\\d{1,2}|${NUMERAL})\\s*分)?`, 'gu');

/** The hour of a day with 24, or null for a number that is no hour. 晚上十二点 is midnight, 中午十二点 is noon. */
function hourOf(hour: number, late: string | undefined): number | null {
  if (hour > 24) return null;
  if (hour === 12 && /^[晚夜]/.test(late ?? '')) return 0;
  return late && hour >= 1 && hour < 12 ? hour + 12 : hour;
}

/** The text with its numbers in digits, also those from 13 on in English, German and French words. Everything else stays as it is. */
export function numbersInDigits(text: string): string {
  return (
    spelledInDigits(text)
      // the wide characters of a Chinese or Japanese keyboard: １５％
      .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?/giu, (all, h: string, m: string | undefined, half: string) => {
        const hour = Number(h);
        return hour < 1 || hour > 12 ? all : `${(hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0)}:${m ?? '00'}`;
      })
      .replace(new RegExp(`百分之\\s*(\\d+(?:\\.\\d+)?|${NUMERAL})`, 'gu'), (all, n: string) => {
        const value = oneNumber(n);
        return value === null ? all : `${value}%`;
      })
      .replace(CLOCK, (all, early: string | undefined, late: string | undefined, h: string, half: string | undefined, m: string | undefined) => {
        const hour = oneNumber(h);
        const minutes = half ? 30 : m ? oneNumber(m) : 0;
        // "10 点" alone may be ten points of a customer's account
        const at = hour === null || minutes === null || minutes > 59 || !(early || late || half || m) ? null : hourOf(hour, late);
        return at === null ? all : ` ${at}:${String(minutes).padStart(2, '0')} `;
      })
      .replace(/(?<!\d|\d[.,])(\d+(?:[.,]\d+)*)\s*([万萬亿億])/gu, (all, n: string, by: string) => {
        const value = Math.round(Number(n.replaceAll(',', '')) * LARGE.get(by)! * 100) / 100;
        return Number.isFinite(value) ? `${value} ` : all;
      })
      .replace(new RegExp(`(${NUMERAL})(?=\\s*${COUNTED}|\\s*(?:点|點))`, 'gu'), (all, n: string) => {
        // 一个 is "a" as often as "one"
        const value = n === '一' ? null : numeral(n);
        return value === null || !Number.isFinite(value) ? all : ` ${value} `;
      })
  );
}

/** The Chinese and Japanese numerals of a text that a unit or a counted thing follows, with where they stand: 三天, 五千元. */
export function cjkNumbers(text: string): Array<{ from: number; to: number; value: number }> {
  if (!/[一二两兩三四五六七八九十百千万萬亿億]/.test(text)) return [];
  const spelled = [...text.matchAll(new RegExp(`(${NUMERAL})(?=\\s*(?:${COUNTED}|(?:時間|日間|週間|ヶ月|か月|カ月|ユーロ|ドル|欧元|美元|営業日|パーセント)))`, 'gu'))].flatMap((m) => {
    const value = m[1] === '一' ? null : numeral(m[1]!);
    return value === null || !Number.isFinite(value) ? [] : [{ from: m.index, to: m.index + m[0].length, value }];
  });
  // 1.5 万元, ５万円, 5千円
  const mixed = [...text.matchAll(/(?<!\d|\d[.,])(\d+(?:[.,]\d+)*)\s*([千万萬亿億])/gu)].map((m) => ({ from: m.index, to: m.index + m[0].length, value: Math.round(Number(m[1]!.replaceAll(',', '')) * (m[2] === '千' ? 1000 : LARGE.get(m[2]!)!) * 100) / 100 }));
  return [...mixed, ...spelled];
}
