package provider

import (
	"fmt"
	"math/big"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// row is an object of Terraform: a value for each attribute.
type row map[string]tftypes.Value

func rowOf(v tftypes.Value) row {
	r := map[string]tftypes.Value{}
	if v.IsKnown() && !v.IsNull() {
		_ = v.As(&r)
	}
	return r
}

func (r row) text(name string) string {
	var text string
	if v, found := r[name]; found && v.IsKnown() && !v.IsNull() {
		_ = v.As(&text)
	}
	return text
}

func (r row) yes(name string) bool {
	var is bool
	if v, found := r[name]; found && v.IsKnown() && !v.IsNull() {
		_ = v.As(&is)
	}
	return is
}

func (r row) texts(name string) []string {
	var items []tftypes.Value
	out := []string{}
	if v, found := r[name]; found && v.IsKnown() && !v.IsNull() && v.As(&items) == nil {
		for _, item := range items {
			var text string
			if item.IsKnown() && !item.IsNull() && item.As(&text) == nil {
				out = append(out, text)
			}
		}
	}
	return out
}

// has: the file says something, also when nobody knows yet what.
func (r row) has(name string) bool {
	v, found := r[name]
	return found && (!v.IsKnown() || !v.IsNull())
}

// checkFields says what is wrong with a file before anybody is asked: what the platform would refuse, at the line where it stands. Of a secret it does not say what
// it is.
func checkFields(fields []*kinds.Field, values row, at path.Path, isSecret bool, diags *diag.Diagnostics) {
	refuse := refuser(isSecret, diags)
	for _, f := range fields {
		v, found := values[f.As]
		here := at.AtName(f.As)
		if f.When != nil && values[f.When.By].IsKnown() {
			by := values.text(f.When.By)
			if by != "" && found && !v.IsNull() && !slices.Contains(f.When.In, by) {
				refuse(here, "It does not belong here", fmt.Sprintf("`%s` belongs to `%s` = %s, and here it is %q.", f.As, f.When.By, either(f.When.In), by))
				continue
			}
			if slices.Contains(f.When.Needed, by) && (!found || v.IsNull()) {
				refuse(at, "Something is missing", fmt.Sprintf("With `%s` = %q it needs `%s`: %s", f.When.By, by, f.As, f.Words))
				continue
			}
		}
		if found && v.IsKnown() && !v.IsNull() {
			checkValue(&f.Shape, v, here, isSecret || f.Secret, diags)
		}
	}
}

// refuser puts what is wrong at its line. The tools print the lines that an error is about, and those would show a secret: about one it only says where it stands.
func refuser(isSecret bool, diags *diag.Diagnostics) func(at path.Path, what, words string) {
	return func(at path.Path, what, words string) {
		if isSecret {
			diags.AddError(what, at.String()+": "+words)
		} else {
			diags.AddAttributeError(at, what, words)
		}
	}
}

// waysOf says what an object can be made of, and whether these fields are one of those.
func waysOf(s *kinds.Shape, given []string) (string, bool) {
	ways := make([]string, len(s.Ways))
	for i, w := range s.Ways {
		all := !slices.ContainsFunc(w.Needs, func(f string) bool { return !slices.Contains(given, f) })
		if all && !slices.ContainsFunc(given, func(f string) bool { return !slices.Contains(w.Needs, f) && !slices.Contains(w.May, f) }) {
			return "", true
		}
		ways[i] = quoted(w.Needs)
	}
	return strings.Join(ways, ", or "), false
}

func either(words []string) string {
	out := make([]string, len(words))
	for i, w := range words {
		out[i] = fmt.Sprintf("%q", w)
	}
	return strings.Join(out, " or ")
}

func checkValue(s *kinds.Shape, v tftypes.Value, at path.Path, isSecret bool, diags *diag.Diagnostics) {
	refuse := func(words string, args ...any) {
		refuser(isSecret, diags)(at, "The platform would refuse it", fmt.Sprintf(words, args...))
	}
	switch s.Type {
	case "string":
		var text string
		if v.As(&text) != nil {
			return
		}
		is := fmt.Sprintf("%q", text)
		if isSecret {
			is = "what is given"
		}
		if len(s.Enum) > 0 && !slices.Contains(s.Enum, text) {
			refuse("It is one of %s, and not %s.", either(s.Enum), is)
			return
		}
		long := len(utf16.Encode([]rune(text)))
		if s.MinLength > 0 && long < s.MinLength {
			if text == "" {
				refuse("It must not be empty.")
			} else {
				refuse("It has at least %d characters.", s.MinLength)
			}
			return
		}
		if s.MaxLength > 0 && long > s.MaxLength {
			refuse("It has at most %d characters, and not %d.", s.MaxLength, long)
			return
		}
		switch s.Pattern {
		case "":
		case "id":
			if !api.IsID(text) {
				refuse("It is an id, such as 01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10, and not %s.", is)
			}
		case "time":
			if _, err := time.Parse(time.RFC3339Nano, text); err != nil {
				refuse("It is a time such as 2027-06-30T18:00:00Z, and not %s.", is)
			}
		case "day":
			if _, err := time.Parse(time.DateOnly, text); err != nil {
				refuse("It is a day such as 2027-06-30, and not %s.", is)
			}
		default:
			if form := pattern(s.Pattern); form != nil && !form.MatchString(text) {
				refuse("It needs another form than %s: %s", is, s.Pattern)
			}
		}
	case "int", "number":
		n := new(big.Float)
		if v.As(&n) != nil {
			return
		}
		if s.Type == "int" && !n.IsInt() {
			refuse("It is a whole number.")
			return
		}
		if s.Min != nil && n.Cmp(big.NewFloat(*s.Min)) < 0 && !same(n, *s.Min) {
			refuse("It is at least %v.", number(*s.Min))
		}
		if s.Max != nil && n.Cmp(big.NewFloat(*s.Max)) > 0 && !same(n, *s.Max) {
			refuse("It is at most %v.", number(*s.Max))
		}
	case "list", "set":
		var items []tftypes.Value
		if v.As(&items) != nil {
			return
		}
		if len(items) < s.MinItems {
			refuse("It has at least %d.", s.MinItems)
		}
		if s.MaxItems > 0 && len(items) > s.MaxItems {
			refuse("It has at most %d, and not %d.", s.MaxItems, len(items))
		}
		for i, item := range items {
			here := at
			if s.Type == "list" {
				here = at.AtListIndex(i)
			}
			if item.IsKnown() && item.IsNull() {
				diags.AddAttributeError(here, "Nothing is no entry", "One of the entries is null. `compact([…])` leaves those out.")
			} else if item.IsKnown() {
				checkValue(s.Of, item, here, isSecret, diags)
			}
		}
	case "map":
		var items map[string]tftypes.Value
		if v.As(&items) != nil {
			return
		}
		for name, item := range items {
			if item.IsKnown() && !item.IsNull() {
				checkValue(s.Of, item, at.AtMapKey(name), isSecret, diags)
			}
		}
	case "object":
		is := rowOf(v)
		checkFields(s.Fields, is, at, isSecret, diags)
		if len(s.Ways) == 0 || !v.IsFullyKnown() {
			return
		}
		given := []string{}
		for _, f := range s.Fields {
			if is.has(f.As) {
				given = append(given, f.As)
			}
		}
		if ways, fits := waysOf(s, given); !fits && len(given) == 0 {
			refuse("It is empty. It needs %s.", ways)
		} else if !fits {
			refuse("It has %s, and it needs %s.", quoted(given), ways)
		}
	}
}

// same: 0.1 of a file is not quite 0.1 of the list.
func same(n *big.Float, is float64) bool {
	f, _ := n.Float64()
	return f == is
}

func number(n float64) string { return big.NewFloat(n).Text('f', -1) }

var (
	patterns   = map[string]*regexp.Regexp{}
	patternsMu sync.Mutex
	unicodes   = regexp.MustCompile(`\\u([0-9a-fA-F]{4})`)
	// how long it is all in all: Go cannot look ahead, and the platform says it when it is too long
	ahead = regexp.MustCompile(`\(\?=\.\{\d+,\d+\}\$\)`)
)

// pattern of the platform as Go has them. Nil: Go does not know such a pattern, and the platform says what is wrong.
func pattern(text string) *regexp.Regexp {
	patternsMu.Lock()
	defer patternsMu.Unlock()
	if is, found := patterns[text]; found {
		return is
	}
	is, err := regexp.Compile(ahead.ReplaceAllString(unicodes.ReplaceAllString(text, `\x{$1}`), ""))
	if err != nil {
		is = nil
	}
	patterns[text] = is
	return is
}
