/// What a basket costs: from three pieces on a tenth less.
func total(_ pieces: Int, _ price: Double) -> Double {
  let all = Double(pieces) * price
  return pieces >= 3 ? all * 0.9 : all
}
