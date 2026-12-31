// Package limits says whether somebody may ask again already.
package limits

import (
	"sync"
	"time"
)

type bucket struct {
	left float64
	at   time.Time
}

// Limiter lets each key through burst times at once, and then perSecond times a second.
type Limiter struct {
	mu        sync.Mutex
	perSecond float64
	burst     float64
	buckets   map[string]*bucket
}

// New makes a limiter.
func New(perSecond float64, burst int) *Limiter {
	return &Limiter{perSecond: perSecond, burst: float64(burst), buckets: map[string]*bucket{}}
}

// Allow says whether key may pass now, and counts it when it may.
func (l *Limiter) Allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	b := l.buckets[key]
	if b == nil {
		b = &bucket{left: l.burst, at: now}
		l.buckets[key] = b
	}
	b.left += now.Sub(b.at).Seconds() * l.perSecond
	if b.left > l.burst {
		b.left = l.burst
	}
	b.at = now
	if b.left < 1 {
		return false
	}
	b.left--
	return true
}

// Sweep forgets keys that did not ask for a while: their bucket is full again.
func (l *Limiter) Sweep(now time.Time) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	gone := 0
	for key, b := range l.buckets {
		if b.left+now.Sub(b.at).Seconds()*l.perSecond >= l.burst {
			delete(l.buckets, key)
			gone++
		}
	}
	return gone
}
