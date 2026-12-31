// Package pool does many things at the same moment, but not too many.
package pool

import (
	"context"
	"errors"
	"sync"
)

// Run calls do for each item, with at most width at the same moment, and answers the results in the order of the items.
// When one fails, the others that did not begin are left out, and the errors come back together.
func Run[In, Out any](ctx context.Context, width int, items []In, do func(context.Context, In) (Out, error)) ([]Out, error) {
	if width < 1 {
		width = 1
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make([]Out, len(items))
	errs := make([]error, len(items))
	places := make(chan struct{}, width)
	var wg sync.WaitGroup
	for i, item := range items {
		select {
		case places <- struct{}{}:
		case <-ctx.Done():
			errs[i] = ctx.Err()
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-places }()
			out, err := do(ctx, item)
			if err != nil {
				errs[i] = err
				cancel()
				return
			}
			results[i] = out
		}()
	}
	wg.Wait()
	return results, errors.Join(errs...)
}
