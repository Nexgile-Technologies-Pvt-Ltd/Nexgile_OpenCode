package store

// Order takes everything of an order out of the store, or nothing when one article is short.
func (s *Store) Order(lines map[string]int) error {
	taken := make(map[string]int, len(lines))
	for sku, n := range lines {
		if err := s.Take(sku, n); err != nil {
			for back, m := range taken {
				// Add refuses only numbers that Take refused before
				_ = s.Add(back, m)
			}
			return err
		}
		taken[sku] = n
	}
	return nil
}
