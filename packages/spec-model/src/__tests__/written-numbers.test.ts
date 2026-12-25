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

  test('what only looks like a number stays: a word, points of an account, "when", "a"', () => {
    for (const text of ['统一处理', '一般情况', '万一失败', '积分 10 点', '库存低于 10 时', '一个会员', 'I am 5 months in', '13 pm', '14:30', '1,000.50']) expect(read(text)).toBe(text);
  });
});
