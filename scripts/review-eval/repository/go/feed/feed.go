// Package feed reads the prices that a supplier offers.
package feed

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

const maxBody = 5 << 20

// Price is one entry of the feed.
type Price struct {
	Sku   string `json:"sku"`
	Cents int64  `json:"cents"`
}

// Client reads feeds. Its http.Client has a time limit.
type Client struct {
	HTTP  *http.Client
	Token string
}

// New makes a client that gives up after ten seconds.
func New(token string) *Client {
	return &Client{HTTP: &http.Client{Timeout: 10 * time.Second}, Token: token}
}

// Prices reads one feed.
func (c *Client) Prices(ctx context.Context, url string) ([]Price, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.Token)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the supplier answered %d", res.StatusCode)
	}
	var prices []Price
	if err := json.NewDecoder(io.LimitReader(res.Body, maxBody)).Decode(&prices); err != nil {
		return nil, fmt.Errorf("the feed cannot be read: %w", err)
	}
	return prices, nil
}

// PricesWithRetry tries again when the supplier does not answer, at most tries times.
func (c *Client) PricesWithRetry(ctx context.Context, url string, tries int, pause time.Duration) ([]Price, error) {
	var last error
	for i := 0; i < tries; i++ {
		if i > 0 {
			select {
			case <-time.After(pause):
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		prices, err := c.Prices(ctx, url)
		if err == nil {
			return prices, nil
		}
		last = err
	}
	return nil, last
}
