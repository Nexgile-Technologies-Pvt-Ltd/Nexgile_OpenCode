import { describe, expect, test } from 'bun:test';
import { numbersInDigits } from '../written-numbers.ts';

const read = (text: string) => numbersInDigits(text).replace(/\s+/g, ' ').trim();

describe('numbers in digits', () => {
  test.each([
    ['三天内退款', '3 天内退款'],
    ['十五个工作日', '15 个工作日'],
    ['两百零三件', '203 件'],
    ['一万二千元', '12000 元'],
    ['1.5 万元', '15000 元'],
    ['百分之五', '5%'],
    ['１５％', '15%'],
    ['二〇二六年', '2026 年'],
    ['三時間以内', '3 時間以内'],
  ])('%s is %s', (written, digits) => expect(read(written)).toBe(digits));

  test.each([
    ['早上 2 点', '2:00'],
    ['下午两点半', '14:30'],
    ['晚上十二点', '0:00'],
    ['中午十二点', '12:00'],
    ['午後3時', '15:00'],
    ['2:30 p.m.', '14:30'],
    ['12 am', '0:00'],
  ])('%s is the time %s', (written, time) => expect(read(written)).toBe(time));

  test.each([
    ['let us say twenty-one days', 'let us say 21 days'],
    ['Fifty people, or fifty five', '50 people, or 55'],
    ['a thirty-day trial', 'a 30-day trial'],
    ['a hundred and fifty euros', '150 euros'],
    ['fifteen hundred', '1500'],
    ['two thousand five hundred and twelve', '2512'],
    ['one million two hundred thousand', '1200000'],
    ['einundzwanzig Tage', '21 Tage'],
    ['Zweihundertfünfzig Euro', '250 Euro'],
    ['zweitausendfünfhundert', '2500'],
    ['dreissig Tage, dreißigtägig', '30 Tage, 30 tägig'],
    ['vingt et un jours', '21 jours'],
    ['quatre-vingt-dix-neuf', '99'],
    ['soixante-dix, cent vingt, deux cents', '70, 120, 200'],
  ])('%s is %s', (spoken, digits) => expect(read(spoken)).toBe(digits));

  test('two numbers beside each other stay two', () => {
    expect(read('between twenty and thirty')).toBe('between 20 and 30');
    expect(read('between one hundred and two hundred')).toBe('between 100 and 200');
    expect(read('five hundred, six hundred')).toBe('500, 600');
    expect(read('thirty-five or forty')).toBe('35 or 40');
  });

  test('small words, days of a month and what only begins like a number stay as they are', () => {
    for (const text of ['one or two', 'twelve months', 'six cents', 'one cent', 'the twenty-first of March', 'a few hundred orders', 'hundreds of orders', 'often', 'Hunderte Kunden', 'unter vier Augen', 'einander', 'Achtung', 'die vierzigste Woche', 'six mois']) expect(read(text)).toBe(text);
  });

  test('what only looks like a number stays: a word, points of an account, "when", "a"', () => {
    for (const text of ['统一处理', '一般情况', '万一失败', '积分 10 点', '库存低于 10 时', '一个会员', 'I am 5 months in', '13 pm', '14:30', '1,000.50']) expect(read(text)).toBe(text);
  });
});
