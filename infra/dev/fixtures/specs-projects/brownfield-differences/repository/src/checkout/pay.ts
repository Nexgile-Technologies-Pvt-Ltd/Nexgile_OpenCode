const TRIES = 3

export async function takePayment(ask: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    if (await ask()) return true
  }
  return false
}
