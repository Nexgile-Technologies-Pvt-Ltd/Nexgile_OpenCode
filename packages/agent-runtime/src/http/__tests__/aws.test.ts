/** The signature of AWS. For S3, the examples of its own page stand in `store/__tests__/objects.test.ts`. */
import { expect, test } from 'bun:test'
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
