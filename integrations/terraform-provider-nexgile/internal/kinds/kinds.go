// Package kinds is the list of every kind of setting of an organisation, with its fields. kinds.json is written from the settings API
// (apps/platform-api/scripts/settings-provider.ts), so the provider and the API cannot say different things.
package kinds

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"strings"
)

//go:embed kinds.json
var text []byte

// Shape is what a value looks like.
type Shape struct {
	// string, bool, int, number, list, set, map, object, or any: a value whose fields depend on another one.
	Type      string   `json:"type"`
	Of        *Shape   `json:"of"`
	Fields    []*Field `json:"fields"`
	Enum      []string `json:"enum"`
	Min       *float64 `json:"min"`
	Max       *float64 `json:"max"`
	MinLength int      `json:"minLength"`
	MaxLength int      `json:"maxLength"`
	MinItems  int      `json:"minItems"`
	MaxItems  int      `json:"maxItems"`
	// A regular expression, or one of `id`, `time` and `day`.
	Pattern string `json:"pattern"`
	// Nulls: this value of the type any is a file of YAML. A field that is null says something, and is not one that is left out.
	Nulls bool `json:"nulls"`
	// Ways are what goes together in an object of which no field says which one it is.
	Ways []Way `json:"ways"`
}

// Way is one way to make an object: the fields it needs, and those it may have besides.
type Way struct {
	Needs []string `json:"needs"`
	May   []string `json:"may"`
}

// When says, of an object that has one of several shapes, for which of them a field is there and for which it is needed.
type When struct {
	By     string   `json:"by"`
	In     []string `json:"in"`
	Needed []string `json:"needed"`
}

// Field is one field of a setting, or of an object inside it.
type Field struct {
	Shape
	// Name is what the API calls it, As what a file calls it.
	Name  string `json:"name"`
	As    string `json:"as"`
	Words string `json:"words"`
	// More is what somebody who sets it has to know besides: which values, how much, and what holds when it is left out.
	More string `json:"more"`

	Required bool `json:"required"`
	Nullable bool `json:"nullable"`
	// Default is what the platform takes when it is left out; empty when only the platform knows.
	Default json.RawMessage `json:"default"`
	Fixed   bool            `json:"fixed"`
	// WriteOnly fields are never read back; of a Secret nobody may see the value.
	WriteOnly bool `json:"writeOnly"`
	Secret    bool `json:"secret"`
	// Ref is the kind whose id it holds, or `=field`: the field that says which.
	Ref string `json:"ref"`
	// Part: the API takes text here, or an object with this field.
	Part string `json:"part"`
	When *When  `json:"when"`
}

// Whole are all the words, for whoever sets it.
func (f *Field) Whole() string { return strings.TrimSpace(f.Words + " " + f.More) }

// HasDefault says whether it is known what the platform takes when the field is left out.
func (f *Field) HasDefault() bool { return len(f.Default) > 0 }

// Key is the field by which one finds a setting: From is where the API has it, a field of the value or `about.x`.
type Key struct {
	As   string `json:"as"`
	From string `json:"from"`
}

// OfAbout is the name inside `about`, and empty for a field of the value.
func (k *Key) OfAbout() string {
	if name, found := strings.CutPrefix(k.From, "about."); found {
		return name
	}
	return ""
}

// Kind is one kind of setting.
type Kind struct {
	Kind        string   `json:"kind"`
	Name        string   `json:"name"`
	Title       string   `json:"title"`
	Why         string   `json:"why"`
	One         bool     `json:"one"`
	May         []string `json:"may"`
	IsProtected bool     `json:"isProtected"`
	Scopes      struct {
		Read  string `json:"read"`
		Write string `json:"write"`
	} `json:"scopes"`
	Key    *Key     `json:"key"`
	Fields []*Field `json:"fields"`
}

func (k *Kind) may(what string) bool {
	for _, is := range k.May {
		if is == what {
			return true
		}
	}
	return false
}

// CanMake: a file makes it and deletes it. Of the others the platform has one from the start, and a file changes it.
func (k *Kind) CanMake() bool   { return k.may("create") }
func (k *Kind) CanChange() bool { return k.may("change") }

// Field finds a field by the name that a file uses.
func (k *Kind) Field(as string) *Field {
	for _, f := range k.Fields {
		if f.As == as {
			return f
		}
	}
	return nil
}

type list struct {
	One            string            `json:"one"`
	ProtectedScope string            `json:"protectedScope"`
	Beside         map[string]string `json:"beside"`
	Member         []struct {
		As    string `json:"as"`
		Type  string `json:"type"`
		Words string `json:"words"`
		Is    string `json:"is"`
	} `json:"member"`
	Kinds []*Kind `json:"kinds"`
}

var all = func() list {
	var l list
	read := json.NewDecoder(bytes.NewReader(text))
	read.DisallowUnknownFields()
	if err := read.Decode(&l); err != nil {
		panic("kinds.json: " + err.Error())
	}
	return l
}()

// One is the id of a setting that an organisation has once.
var One = all.One

// ProtectedScope is what a token needs besides for what the page asks a fresh sign-in for.
var ProtectedScope = all.ProtectedScope

// Beside gives the words of an attribute that stands beside the fields of a setting, with pairs of a name in braces and what stands there.
func Beside(name string, by ...string) string {
	words, found := all.Beside[name]
	if !found {
		panic("kinds.json says nothing about " + name)
	}
	for i := 0; i+1 < len(by); i += 2 {
		words = strings.ReplaceAll(words, "{"+by[i]+"}", by[i+1])
	}
	return words
}

// Member gives the words of an attribute of a person.
func Member(as string) string {
	for _, m := range all.Member {
		if m.As == as {
			return m.Words
		}
	}
	panic("kinds.json says nothing about " + as + " of a person")
}

// All kinds, in the order of the API.
func All() []*Kind { return all.Kinds }

// Of finds a kind by the name that the API uses; nil when there is none.
func Of(kind string) *Kind {
	for _, k := range all.Kinds {
		if k.Kind == kind {
			return k
		}
	}
	return nil
}
