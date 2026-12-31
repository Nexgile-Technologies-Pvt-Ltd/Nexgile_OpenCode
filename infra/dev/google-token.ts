/** Which of the made-up programs a token of Google is for: they all have the address where Google gives one, and the account that asks says whose it is. */
export function isForProject(project: string, host: string, body: ArrayBuffer): boolean {
  if (host !== 'oauth2.googleapis.com') return false
  const claims = new URLSearchParams(Buffer.from(body).toString('utf8')).get('assertion')?.split('.')[1] ?? ''
  return Buffer.from(claims, 'base64url').toString('utf8').includes(`@${project}.iam.gserviceaccount.com`)
}
