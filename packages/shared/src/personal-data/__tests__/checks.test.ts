/** DSI-6: check digits and ranges. Every number is made up; the right ones pass their published rule. */
import { describe, expect, it } from 'bun:test';
import * as c from '../checks.ts';

/** `valid(right)` holds, and no other last digit or letter does. */
function onlyThisCheckDigit(valid: (id: string) => boolean, right: string, alphabet = '0123456789') {
  expect({ right, valid: valid(right) }).toEqual({ right, valid: true });
  const others = Array.from(alphabet).filter(x => x !== right.slice(-1)).map(x => right.slice(0, -1) + x);
  expect(others.filter(valid)).toEqual([]);
}

describe('check digits', () => {
  it('cards: Luhn, a network that exists, and its length', () => {
    onlyThisCheckDigit(c.cardValid, '4006734692523202');
    onlyThisCheckDigit(c.cardValid, '5346139067881696');
    onlyThisCheckDigit(c.cardValid, '371449635398431');
    // right check digit, but no network starts with 9 and a Visa has no 15 digits
    expect(c.luhnValid('9006734692523201')).toBe(true);
    expect(c.cardValid('9006734692523201')).toBe(false);
    expect(c.luhnValid('400673469252324')).toBe(true);
    expect(c.cardValid('400673469252324')).toBe(false);
    expect(c.cardValid('4000000000000000')).toBe(false);
    expect(c.luhnValid('')).toBe(false);
  });

  it('IBAN: the length of its country and mod 97', () => {
    for (const iban of ['DE59647436734820990788', 'GB78NEXG58087213663790', 'FR0930041320517658791844315', 'NL53NEXG9725687424']) {
      expect({ iban, valid: c.ibanValid(iban) }).toEqual({ iban, valid: true });
      expect(c.ibanValid(iban.slice(0, -1))).toBe(false);
      expect(c.ibanValid(iban.slice(0, 5) + (iban[5] === '1' ? '2' : '1') + iban.slice(6))).toBe(false);
    }
    expect(c.ibanValid('ZZ59647436734820990788')).toBe(false);
    expect(c.ibanValid('')).toBe(false);
  });

  it('national numbers, country by country', () => {
    onlyThisCheckDigit(c.germanTaxIdValid, '70871265935');
    expect(c.germanTaxIdValid('12345678901')).toBe(false); // ten different digits
    onlyThisCheckDigit(c.germanPensionIdValid, '15070649C103');
    expect(c.germanPensionIdValid('15451349C103')).toBe(false); // no month 13
    onlyThisCheckDigit(c.spanishIdValid, '12345678Z', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    onlyThisCheckDigit(c.spanishIdValid, 'X1234567L', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    onlyThisCheckDigit(c.italianTaxCodeValid, 'RSSMRA85T10A562S', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    onlyThisCheckDigit(c.dutchBsnValid, '111222333');
    onlyThisCheckDigit(c.swissIdValid, '7569217076985');
    onlyThisCheckDigit(c.polishIdValid, '44051401359');
    onlyThisCheckDigit(c.swedishIdValid, '8112189876');
    onlyThisCheckDigit(c.indianAadhaarValid, '234123412346');
    onlyThisCheckDigit(c.brazilianCpfValid, '52998224725');
    expect(c.brazilianCpfValid('11111111111')).toBe(false);
    expect(c.frenchSocialSecurityValid('255081416802538')).toBe(true);
    expect(c.frenchSocialSecurityValid('255081416802539')).toBe(false);
    expect(c.belgianIdValid('85073003328')).toBe(true);
    expect(c.belgianIdValid('85073003329')).toBe(false);
    // Austria: the check digit is the fourth, 1 January 1980
    const austrian = Array.from({ length: 10 }, (_, d) => `123${d}010180`).filter(c.austrianIdValid);
    expect(austrian).toHaveLength(1);
  });

  it('the ranges of numbers without a check digit', () => {
    expect(c.socialSecurityNumberValid('125177153')).toBe(true);
    for (const id of ['000177153', '666177153', '912177153', '125007153', '125170000', '12517715']) expect({ id, valid: c.socialSecurityNumberValid(id) }).toEqual({ id, valid: false });
    expect(c.nationalInsuranceNumberValid('AB123456C')).toBe(true);
    for (const id of ['BG123456C', 'QQ123456C', 'AB123456E', 'AO123456C']) expect({ id, valid: c.nationalInsuranceNumberValid(id) }).toEqual({ id, valid: false });
  });

  it('IP addresses of somebody, not of a network, a machine room or a guide', () => {
    const isPublic = (ip: string) => {
      const parts = c.ipv4Parts(ip);
      return parts !== null && c.publicIpv4(parts);
    };
    expect(['84.31.206.148', '178.12.27.191', '100.63.0.1', '172.32.0.1'].filter(ip => !isPublic(ip))).toEqual([]);
    expect(['10.0.0.1', '172.16.4.4', '192.168.1.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '192.0.2.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '84.31.206.0', '8.8.8.8', '256.1.1.1', '1.2.3', '01.2.3.4'].filter(isPublic)).toEqual([]);
    expect(['2a02:8071:41:9:1c2d:33aa:5b1:77', '2a02:8071:41:9::77'].filter(ip => !c.publicIpv6(ip))).toEqual([]);
    expect(['::1', 'fe80::1:2:3:4', '2001:db8:1:2::3', 'fd00:1:2:3::4', '2606:4700:4700::1111', 'dead::beef', '2a02:8071::1', '2a02::1::2', '12:30:45'].filter(c.publicIpv6)).toEqual([]);
  });
});
