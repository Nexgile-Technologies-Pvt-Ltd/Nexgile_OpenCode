// Package store keeps how many pieces of each article are there. Many requests use one Store at the same moment.
package store

import (
	"errors"
	"sort"
	"sync"
)

// ErrNotEnough says that fewer pieces are there than were asked for.
var ErrNotEnough = errors.New("not enough pieces")

// Store must not be copied after its first use.
type Store struct {
	mu     sync.RWMutex
	pieces map[string]int
}

// New makes an empty store.
func New() *Store { return &Store{pieces: map[string]int{}} }

// Add puts n pieces more into the store.
func (s *Store) Add(sku string, n int) error {
	if n <= 0 {
		return errors.New("add takes more than nothing")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pieces[sku] += n
	return nil
}

// Take takes n pieces out, or none when fewer are there.
func (s *Store) Take(sku string, n int) error {
	if n <= 0 {
		return errors.New("take takes more than nothing")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pieces[sku] < n {
		return ErrNotEnough
	}
	s.pieces[sku] -= n
	if s.pieces[sku] == 0 {
		delete(s.pieces, sku)
	}
	return nil
}

// Count answers how many pieces are there.
func (s *Store) Count(sku string) int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.pieces[sku]
}

// Skus answers the articles that are there, sorted.
func (s *Store) Skus() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	skus := make([]string, 0, len(s.pieces))
	for sku := range s.pieces {
		skus = append(skus, sku)
	}
	sort.Strings(skus)
	return skus
}
