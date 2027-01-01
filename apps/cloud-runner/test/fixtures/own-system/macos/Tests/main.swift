func check(_ what: String, _ one: Double, _ other: Double) { if one != other { fatalError("FAILED: \(what): \(one)") } }
check("two pieces have no discount", total(2, 5), 10)
check("three pieces have one", total(3, 5), 13.5)
print("2 tests passed")
