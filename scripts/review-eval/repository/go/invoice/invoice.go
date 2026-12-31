// Package invoice works out what a customer pays. Amounts are whole cents.
package invoice

import "errors"

// Line is one article of an invoice.
type Line struct {
	Name  string
	Cents int64
	Count int64
	// TaxPercent is 0, 7 or 19.
	TaxPercent int64
}

// ErrCurrency says that amounts of two currencies cannot be added.
var ErrCurrency = errors.New("two currencies")

// Money is an amount with its currency.
type Money struct {
	Cents    int64
	Currency string
}

// Add adds two amounts of the same currency.
func (m Money) Add(o Money) (Money, error) {
	if m.Currency != o.Currency {
		return Money{}, ErrCurrency
	}
	return Money{Cents: m.Cents + o.Cents, Currency: m.Currency}, nil
}

// Tax answers the tax of a net amount, rounded to the nearest cent, half a cent up.
func Tax(netCents, percent int64) int64 {
	return (netCents*percent + 50) / 100
}

// Total answers net and tax. Tax is rounded once for each rate, as the law asks, and not for each line.
func Total(lines []Line) (net, tax int64) {
	byRate := map[int64]int64{}
	for _, l := range lines {
		sum := l.Cents * l.Count
		net += sum
		byRate[l.TaxPercent] += sum
	}
	for percent, sum := range byRate {
		tax += Tax(sum, percent)
	}
	return net, tax
}

// Discount answers the amount after percent off. More than everything, or less than nothing, is an error.
func Discount(cents, percent int64) (int64, error) {
	if percent < 0 || percent > 100 {
		return 0, errors.New("a discount is from 0 to 100 percent")
	}
	return cents - cents*percent/100, nil
}
