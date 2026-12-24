/**
 * Personal data in Chinese, in running text and in tables (dev12, #1117). Chinese has no spaces between its words, so a
 * value touches the letters around it. All of it is made up: no region has the number 880101.
 */
import { describe, expect, it } from 'bun:test';
import { findPersonalData, scanPersonalData } from '../find.ts';
import { columnLetters } from '../kinds.ts';
import { headingKind } from '../tables.ts';

const found = (text: string) => scanPersonalData(text).places.map(p => `${p.kind}: ${text.slice(p.start, p.end)}`);
const columns = (text: string) =>
  findPersonalData(text, { format: 'csv' }).flatMap(f => f.columns.map(c => `${columnLetters(c.column)} ${f.kind} ${c.matching}/${c.filled}`)).sort();

describe('a value in a Chinese sentence', () => {
  it('is found although it touches the letters around it', () => {
    const rows: Array<[text: string, ...values: string[]]> = [
      ['请发邮件至li.qiang@web-post.net确认收货', 'email: li.qiang@web-post.net'],
      ['邮箱：li.qiang@web-post.com.cn。', 'email: li.qiang@web-post.com.cn'],
      ['请联系张敏，手机13800138000（工作日）', 'phone: 13800138000'],
      ['联系电话：138 0013 8000，座机0571-88886666转8', 'phone: 138 0013 8000', 'phone: 0571-88886666'],
      ['電話是+86 138 0013 8000嗎', 'phone: +86 138 0013 8000'],
      ['身份证号88010119900501007X已核对', 'national_id: 88010119900501007X'],
      ['工号A7，88010119900501007x', 'national_id: 88010119900501007x'],
      ['出生日期：1990年5月1日', 'birth_date: 1990年5月1日'],
      ['李强，1990年5月1日出生', 'birth_date: 1990年5月1日'],
      ['生日1990/5/1，会员', 'birth_date: 1990/5/1'],
      ['卡号4006734692523202付款', 'card: 4006734692523202'],
      ['汇入DE59647436734820990788后', 'iban: DE59647436734820990788'],
      ['来自84.31.206.148的请求', 'ip_address: 84.31.206.148'],
    ];
    expect(rows.map(([text]) => found(text))).toEqual(rows.map(([, ...values]) => values));
  });

  it('is not made out of a price, an order, a version, a sample or a day', () => {
    for (const text of [
      '订单号13800138000已发货',
      '2026年5月1日生效，1999年1月1日上线',
      '版本17.8.95.1，见4.2.1.3节',
      '请写信给user@example.com或support@web-post.net',
      '身份证号880101199005010071', // a wrong check digit
      '流水号880101199013010018', // a month that does not exist
      '积分满100可抵1元，单笔最高50%',
      '手机品牌的销售额增长了12.5%，共13800件',
    ]) expect([text, found(text)]).toEqual([text, []]);
  });

  it('still finds a mailbox of another script', () => {
    expect(found('Write to 李强@例子.中国 or jürgen@müller-bau.de.')).toEqual(['email: 李强@例子.中国', 'email: jürgen@müller-bau.de']);
  });
});

describe('a table with Chinese headings', () => {
  it('knows them by what they say at their end, in simplified and traditional letters', () => {
    const kinds: Record<string, string[]> = {
      email: ['邮箱', '电子邮箱', '邮箱地址', '電子郵件', 'Email地址'],
      phone: ['手机号', '手机号码', '联系电话', '收货人手机号', '手機號碼', '手机号（必填）'],
      national_id: ['身份证号', '身份证号码', '证件号码', '身份證'],
      card: ['银行卡号', '银行账号', '信用卡'],
      birth_date: ['出生日期', '生日', '出生年月'],
      address: ['收货地址', '详细地址', '住址'],
      ip_address: ['IP地址', '登录 IP 地址'],
      person_name: ['姓名', '客户姓名', '联系人', '收货人', '负责人', '收貨人', '户名'],
    };
    for (const [kind, headings] of Object.entries(kinds)) expect(headings.map(h => `${h}: ${headingKind(h)?.kind}`)).toEqual(headings.map(h => `${h}: ${kind}`));
    expect(['客户', '会员', '用户'].map(h => headingKind(h))).toEqual(Array(3).fill({ kind: null, maybePerson: true }));
    expect(['编号', '规则名称', '商品名称', '手机品牌', '生日礼包', '每元抵扣积分', '订单号', '状态', '数量', '邮编'].map(h => headingKind(h))).toEqual(Array(10).fill(null));
  });

  const text = [
    '编号,规则名称,每元抵扣积分,生效日期,联系人,手机号,收货地址,身份证号,出生日期',
    '1,积分抵扣,100,2026-01-01,王小明,13800138000,浙江省杭州市西湖区文三路100号5栋2单元301室,88010119900501007X,1990年5月1日',
    '2,会员日双倍,200,2026-06-18,阿依古丽·买买提,13900139000,上海市徐汇区漕溪北路八百号,880101198511120015,1985/11/12',
  ].join('\n');
  it('has columns of people, and the others are left alone', () => {
    expect(columns(text)).toEqual(['E person_name 2/2', 'F phone 2/2', 'G address 2/2', 'H national_id 2/2', 'I birth_date 2/2']);
  });

  it('does not take a department, a yes or a sentence for a person, and a customer only beside another personal column', () => {
    expect(columns('负责人,手机号\n平台运营部门,是\n仓储物流中心,否')).toEqual([]);
    expect(columns('客户,数量\n王小明,3\n李四,4')).toEqual([]);
    expect(columns('客户,联系电话\n王小明,13800138000\n欧阳小红,13900139000')).toEqual(['A person_name 2/2', 'B phone 2/2']);
    expect(columns('客户,联系电话\n翡翠市场,13800138000\n北京某某有限公司,13900139000')).toEqual(['B phone 2/2']);
  });
});
