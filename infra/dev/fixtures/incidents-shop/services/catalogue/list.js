export const list = (parts, by = 'title') => [...parts].sort((a, b) => (a[by] < b[by] ? -1 : a[by] > b[by] ? 1 : 0))
