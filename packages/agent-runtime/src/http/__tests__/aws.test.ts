/** The signature of AWS. For S3, the examples of its own page stand in `store/__tests__/objects.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { signedForAws } from '../aws.ts'

const signatureOf = (...[request, credentials, about]: Parameters<typeof signedForAws>): string => signedForAws(request, credentials, about).authorization!.split('Signature=')[1]!

test('is the one of the first example of AWS for all its services', () => {
  // "get-vanilla" of the test suite that AWS publishes for this signature, with the key that it shows
  const headers = signedForAws({ method: 'GET', host: 'example.amazonaws.com', path: '/' }, { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }, { service: 'service', region: 'us-east-1', now: new Date('2015-08-30T12:36:00Z') })
  expect(headers).toEqual({
    host: 'example.amazonaws.com', 'x-amz-date': '20150830T123600Z',
    authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request,SignedHeaders=host;x-amz-date,Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
  })
})

test("is the one that AWS's own library makes for a model of Bedrock, also with a session and with a name that has : and / in it", () => {
  const sign = (model: string, sessionToken?: string) =>
    signatureOf(
      { method: 'POST', host: 'bedrock-runtime.eu-central-1.amazonaws.com', path: `/model/${encodeURIComponent(model)}/invoke`, headers: { 'content-type': 'application/json' }, body: '{"inputText":"Grüße"}' },
      { accessKeyId: 'MADEUPKEY', secretAccessKey: 'made-up/secret+1', ...(sessionToken !== undefined && { sessionToken }) },
      { service: 'bedrock', region: 'eu-central-1', now: new Date('2026-12-28T04:05:06Z') },
    )
  // made with @smithy/signature-v4 5
  expect(sign('amazon.titan-embed-text-v2:0')).toBe('16dab46cd1a72f79a1132ccb1ac932149ff6961e931058911a4e2425e9a7ee07')
  expect(sign('arn:aws:bedrock:eu-central-1:123456789012:inference-profile/eu.cohere.embed-v4:0', 'made-up-session')).toBe('12fac7fd46d98cac1c0b8703c33d08985a5136d07d7af74237f4571a228f25f7')
})

describe('a request with a path and a query is signed as AWS says', () => {
  const HOST = 'example.amazonaws.com'
  const ask = (request: Partial<Parameters<typeof signedForAws>[0]>) =>
    signatureOf({ method: 'GET', host: HOST, path: '/', ...request }, { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }, { service: 'service', region: 'us-east-1', now: new Date('2015-08-30T12:36:00Z') })
  // the first three are from the test suite that AWS publishes, and the rest from its own library (@smithy/signature-v4)
  test.each<[string, Partial<Parameters<typeof signedForAws>[0]>, string]>([
    ['names in their order', { query: [['Param2', 'value2'], ['Param1', 'value1']] }, 'b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500'],
    ['one name twice', { query: [['Param1', 'value2'], ['Param1', 'value1']] }, '5772eed61e12b33fae39ee5e7012498b51d56abc0abb7c60486157bd471c4694'],
    ['a form', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'Param1=value1' }, 'ff11897932ad3f4e8b18135d722051e5ac45fc38421b1da7b9d196a0fe09473a'],
    ['two slashes', { path: '//example//' }, '9a624bd73a37c9a373b5312afbebe7a714a789de108f0bdfe846570885f57e84'],
    ['a space in the path', { path: '/example%20space/' }, '446b817944c553435b35e813c261ff4e161fff982d1bacdef1c87f6785dd1662'],
    ['another alphabet', { path: '/%E1%88%B4' }, '697b34846207a3f72246f99d74ae1ee4fe54f44bb06730c58a0d339eb079596d'],
    ['names that begin alike', { query: [['a.b', '3'], ['a', '2'], ['a-b', '1']] }, '44dc915e128fb18b4aa281bdd0e58275925ae406bc0749e7e6745ec53b158543'],
  ])('%s', (_, request, signature) => {
    expect(ask(request)).toBe(signature)
  })
  test('all of it together, with a session', () => {
    expect(
      signatureOf(
        { method: 'POST', host: 'orders.example.com', path: '/v1/orders/A%2F17%20x', query: [['z', '2'], ['q', "a+b c'd"], ['z', '1']], headers: { 'content-type': 'application/json' }, body: '{"n":"Grüße"}' },
        { accessKeyId: 'MADEUPKEYMADEUPKEY', secretAccessKey: 'made-up/secret+1', sessionToken: 'made-up-session' },
        { service: 'execute-api', region: 'eu-central-1', now: new Date('2026-12-28T04:05:06Z') },
      ),
    ).toBe('fe0cfa9e5454d8b34e2a0f234538a83162b1e7e3fa97265190ebdedd6f5feffb')
  })
})
