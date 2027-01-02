/**
 * A number divided by another one. DuckDB divides with doubles, which have 15 digits, and the other databases do not: a sum of such numbers would differ. So this divides as somebody does by
 * hand, with the rest (`%` is exact): the whole number first, then twice eight digits behind the point. The last one is rounded. Divided by zero it is no value.
 *
 * A double is exact up to 15 digits, and each of the three parts has fewer. When the whole number has more, the question ends and nobody gets a number that is nearly right.
 */
const EIGHT = '100000000'
export const QUOTIENT = [
  // how often "y" is in "x", without the rest
  'create macro whole_of(x, y) as cast(cast(round((x - x % y) / y) as decimal(15, 0)) as decimal(38, 0))',
  // without the zero there would be room for 18 digits only, and the rest of two amounts above a hundred million has more of them
  `create macro rest_of(x, y) as ((x % y) + cast(0 as decimal(19, 0))) * ${EIGHT}`,
  `create macro with_digits(whole, rest, y) as cast(((whole * ${EIGHT} + whole_of(rest, y)) * ${EIGHT} + whole_of(rest_of(rest, y), y)) * 0.0000000000000001 as decimal(38, 15))`,
  'create macro quotient_of(x, y) as with_digits(whole_of(x, y), rest_of(x, y), y)',
  'create macro quotient(x, y) as quotient_of(x, nullif(y, 0))',
].join(';\n')
