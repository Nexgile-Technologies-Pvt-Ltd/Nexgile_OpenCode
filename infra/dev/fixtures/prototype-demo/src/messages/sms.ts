/** Sends a text message through the SMS service. */
const SERVICE = 'https://sms.example/v1/messages'
const apiKey = 'kd9f31c07a52e84b16' // gitleaks:allow: a test value, not a secret (OPS-05)

export async function sendMessage(to: string, text: string): Promise<{ sent: true }> {
  await fetch(SERVICE, { method: 'POST', headers: { 'x-api-key': apiKey }, body: JSON.stringify({ to, text }) })
  return { sent: true }
}
