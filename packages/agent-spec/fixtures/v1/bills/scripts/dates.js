const day = (value) => {
  const text = String(value).slice(0, 10)
  const date = new Date(`${text}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(text)) throw new RangeError('This is no date')
  return text
}

export function judge(seen, { order = [] }) {
  const answer = seen.output
  // A date that is not there yet is left out
  const dates = order.filter((name) => answer[name]).map((name) => [name, day(answer[name])])
  if (dates.length === 0) return { mark: 'wrong', reason: `None of these dates is there: ${order.join(', ')}`, places: order }
  for (const [index, [second, after]] of dates.entries()) {
    const [first, before] = dates[index - 1] ?? [second, after]
    if (after < before) return { mark: 'wrong', reason: `${second} is ${after}, and ${first} is ${before}`, places: [second] }
  }
  return { mark: 'right', reason: `Dates that are there, in their order: ${dates.length}` }
}
