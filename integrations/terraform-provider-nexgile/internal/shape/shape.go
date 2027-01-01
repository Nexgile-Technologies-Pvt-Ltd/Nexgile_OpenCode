// Package shape turns values of Terraform into the JSON of the platform and back, by the list of kinds.
//
// A file says less than the platform: what is left out there is a default here. So inside an object a field that has its default is read as left out, and the same
// file is no change.
package shape

import (
	"encoding/json"
	"fmt"
	"math/big"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/hashicorp/terraform-plugin-go/tftypes"
	"golang.org/x/text/unicode/norm"
)

// Precision of a number, the same as Terraform has.
const precision = 512

// Type is the type of a shape in Terraform.
func Type(s *kinds.Shape) tftypes.Type {
	switch s.Type {
	case "string":
		return tftypes.String
	case "bool":
		return tftypes.Bool
	case "int", "number":
		return tftypes.Number
	case "list":
		return tftypes.List{ElementType: Type(s.Of)}
	case "set":
		return tftypes.Set{ElementType: Type(s.Of)}
	case "map":
		return tftypes.Map{ElementType: Type(s.Of)}
	case "object":
		return tftypes.Object{AttributeTypes: Types(s.Fields)}
	case "any":
		return tftypes.DynamicPseudoType
	}
	panic("a shape that nobody knows: " + s.Type)
}

// Types are the types of the fields of an object.
func Types(fields []*kinds.Field) map[string]tftypes.Type {
	types := make(map[string]tftypes.Type, len(fields))
	for _, f := range fields {
		types[f.As] = Type(&f.Shape)
	}
	return types
}

// Null is the value of a field that is left out.
func Null(s *kinds.Shape) tftypes.Value { return tftypes.NewValue(Type(s), nil) }

// Number of Terraform from the text of a number.
func number(text string) (*big.Float, error) {
	n, _, err := big.ParseFloat(text, 10, precision, big.ToNearestEven)
	return n, err
}

func numberText(n *big.Float) json.Number {
	if n.IsInt() {
		return json.Number(n.Text('f', 0))
	}
	return json.Number(n.Text('g', -1))
}

// Encode gives the JSON of a value that is known and not null.
func Encode(s *kinds.Shape, v tftypes.Value) (any, error) {
	switch s.Type {
	case "string":
		var text string
		err := v.As(&text)
		return text, err
	case "bool":
		var is bool
		err := v.As(&is)
		return is, err
	case "int", "number":
		n := new(big.Float)
		err := v.As(&n)
		return numberText(n), err
	case "list", "set":
		var items []tftypes.Value
		if err := v.As(&items); err != nil {
			return nil, err
		}
		out := make([]any, 0, len(items))
		for i, item := range items {
			if item.IsNull() {
				return nil, fmt.Errorf("entry %d is null", i)
			}
			one, err := Encode(s.Of, item)
			if err != nil {
				return nil, err
			}
			out = append(out, one)
		}
		return out, nil
	case "map":
		var items map[string]tftypes.Value
		if err := v.As(&items); err != nil {
			return nil, err
		}
		out := make(map[string]any, len(items))
		for name, item := range items {
			if item.IsNull() {
				continue
			}
			one, err := Encode(s.Of, item)
			if err != nil {
				return nil, err
			}
			out[name] = one
		}
		return out, nil
	case "object":
		var items map[string]tftypes.Value
		if err := v.As(&items); err != nil {
			return nil, err
		}
		return encodeFields(s.Fields, items, false)
	case "any":
		return encodeAny(v, s.Nulls)
	}
	return nil, fmt.Errorf("a shape that nobody knows: %s", s.Type)
}

// encodeAny takes a value as it is written, whatever type it has. A field that is null is left out, unless `nulls` says that it means something.
func encodeAny(v tftypes.Value, nulls bool) (any, error) {
	if v.IsNull() {
		return nil, nil
	}
	switch t := v.Type(); {
	case t.Is(tftypes.String):
		return Encode(&kinds.Shape{Type: "string"}, v)
	case t.Is(tftypes.Bool):
		return Encode(&kinds.Shape{Type: "bool"}, v)
	case t.Is(tftypes.Number):
		return Encode(&kinds.Shape{Type: "number"}, v)
	case t.Is(tftypes.Object{}), t.Is(tftypes.Map{}):
		var items map[string]tftypes.Value
		if err := v.As(&items); err != nil {
			return nil, err
		}
		out := make(map[string]any, len(items))
		for name, item := range items {
			if item.IsNull() && !nulls {
				continue
			}
			one, err := encodeAny(item, nulls)
			if err != nil {
				return nil, err
			}
			out[name] = one
		}
		return out, nil
	default:
		var items []tftypes.Value
		if err := v.As(&items); err != nil {
			return nil, err
		}
		out := make([]any, 0, len(items))
		for _, item := range items {
			one, err := encodeAny(item, nulls)
			if err != nil {
				return nil, err
			}
			out = append(out, one)
		}
		return out, nil
	}
}

// Text of a field that says which of several shapes an object has; empty when it is not known.
func textOf(v tftypes.Value) string {
	var text string
	if v.IsKnown() && !v.IsNull() && v.Type() != nil && v.Type().Is(tftypes.String) {
		_ = v.As(&text)
	}
	return text
}

// EncodeFields gives the JSON of the fields of a setting. One that is empty is null where the platform has a word for nothing, and is not there otherwise.
func EncodeFields(fields []*kinds.Field, values map[string]tftypes.Value) (map[string]any, error) {
	return encodeFields(fields, values, true)
}

// An object is written as a whole, so what is empty inside it is left out, unless the platform wants to hear it.
func encodeFields(fields []*kinds.Field, values map[string]tftypes.Value, isWhole bool) (map[string]any, error) {
	out := map[string]any{}
	for _, f := range fields {
		v, found := values[f.As]
		if !found || !v.IsKnown() {
			continue
		}
		if v.IsNull() {
			if f.Nullable && (isWhole || f.HasDefault()) && f.Part == "" && (f.When == nil || slices.Contains(f.When.In, textOf(values[f.When.By]))) {
				if _, is := out[f.Name]; !is {
					out[f.Name] = nil
				}
			}
			continue
		}
		one, err := Encode(&f.Shape, v)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", f.As, err)
		}
		if f.Part == "" {
			out[f.Name] = one
			continue
		}
		join(out, f, one)
	}
	return out, nil
}

// join puts the part of an object into the value that it belongs to: `url_secret_ref` into `url`.
func join(out map[string]any, f *kinds.Field, one any) {
	if f.Type != "map" {
		object, _ := out[f.Name].(map[string]any)
		if object == nil {
			object = map[string]any{}
			out[f.Name] = object
		}
		object[f.Part] = one
		return
	}
	whole, _ := out[f.Name].(map[string]any)
	if whole == nil {
		whole = map[string]any{}
		out[f.Name] = whole
	}
	for name, value := range one.(map[string]any) {
		object, _ := whole[name].(map[string]any)
		if object == nil {
			object = map[string]any{}
			whole[name] = object
		}
		object[f.Part] = value
	}
}

// Decode gives the value for JSON that is there and not null.
func Decode(s *kinds.Shape, is any) (tftypes.Value, error) {
	wrong := func() (tftypes.Value, error) {
		return tftypes.Value{}, fmt.Errorf("the platform says %s where this version of the provider knows a %s", kindOf(is), s.Type)
	}
	switch s.Type {
	case "string":
		text, ok := is.(string)
		if !ok {
			return wrong()
		}
		if s.Pattern == "time" {
			text = shortTime(text)
		}
		return tftypes.NewValue(tftypes.String, text), nil
	case "bool":
		if yes, ok := is.(bool); ok {
			return tftypes.NewValue(tftypes.Bool, yes), nil
		}
	case "int", "number":
		if text, ok := is.(json.Number); ok {
			n, err := number(text.String())
			if err != nil {
				return wrong()
			}
			return tftypes.NewValue(tftypes.Number, n), nil
		}
	case "list", "set":
		items, ok := is.([]any)
		if !ok {
			return wrong()
		}
		out := make([]tftypes.Value, 0, len(items))
		for i, item := range items {
			one, err := Decode(s.Of, item)
			if err != nil {
				return tftypes.Value{}, fmt.Errorf("[%d]: %w", i, err)
			}
			out = append(out, one)
		}
		return tftypes.NewValue(Type(s), out), nil
	case "map":
		items, ok := is.(map[string]any)
		if !ok {
			return wrong()
		}
		out := make(map[string]tftypes.Value, len(items))
		for name, item := range items {
			one, err := Decode(s.Of, item)
			if err != nil {
				return tftypes.Value{}, fmt.Errorf("[%q]: %w", name, err)
			}
			out[name] = one
		}
		return tftypes.NewValue(Type(s), out), nil
	case "object":
		items, ok := is.(map[string]any)
		if !ok {
			return wrong()
		}
		out, err := DecodeFields(s.Fields, items)
		if err != nil {
			return tftypes.Value{}, err
		}
		return tftypes.NewValue(Type(s), out), nil
	case "any":
		return decodeAny(is, func(name string) string { return name }), nil
	}
	return wrong()
}

func kindOf(is any) string {
	switch is.(type) {
	case nil:
		return "nothing"
	case string:
		return "a text"
	case bool:
		return "yes or no"
	case json.Number:
		return "a number"
	case []any:
		return "a list"
	}
	return "an object"
}

// shortTime leaves out the parts of a second when there are none: `2027-06-30T00:00:00.000Z` is what a file writes as `2027-06-30T00:00:00Z`.
func shortTime(text string) string {
	if at, err := time.Parse(time.RFC3339Nano, text); err == nil {
		return at.Format(time.RFC3339Nano)
	}
	return text
}

func decodeAny(is any, name func(string) string) tftypes.Value {
	switch v := is.(type) {
	case string:
		return tftypes.NewValue(tftypes.String, v)
	case bool:
		return tftypes.NewValue(tftypes.Bool, v)
	case json.Number:
		if n, err := number(v.String()); err == nil {
			return tftypes.NewValue(tftypes.Number, n)
		}
	case []any:
		types, items := make([]tftypes.Type, len(v)), make([]tftypes.Value, len(v))
		for i, one := range v {
			items[i] = decodeAny(one, name)
			types[i] = items[i].Type()
		}
		return tftypes.NewValue(tftypes.Tuple{ElementTypes: types}, items)
	case map[string]any:
		types, items := map[string]tftypes.Type{}, map[string]tftypes.Value{}
		for key, one := range v {
			items[name(key)] = decodeAny(one, name)
			types[name(key)] = items[name(key)].Type()
		}
		return tftypes.NewValue(tftypes.Object{AttributeTypes: types}, items)
	}
	return tftypes.NewValue(tftypes.DynamicPseudoType, nil)
}

// DecodeAbout gives what the platform says besides, with the names that a file uses.
func DecodeAbout(about map[string]any) tftypes.Value { return decodeAny(about, Snake) }

// Snake is `fullName` as `full_name`.
func Snake(name string) string {
	var out strings.Builder
	for i, r := range name {
		if r >= 'A' && r <= 'Z' {
			if i > 0 {
				out.WriteByte('_')
			}
			r += 'a' - 'A'
		}
		if r == '-' {
			r = '_'
		}
		out.WriteRune(r)
	}
	return out.String()
}

// DecodeFields reads the fields of an object inside a setting: what has its default, or is not there, is left out.
func DecodeFields(fields []*kinds.Field, is map[string]any) (map[string]tftypes.Value, error) {
	out := make(map[string]tftypes.Value, len(fields))
	for _, f := range fields {
		v, err := DecodeField(f, is)
		if err != nil {
			return nil, err
		}
		if f.HasDefault() && !v.IsNull() && isDefault(f, v) {
			v = Null(&f.Shape)
		}
		out[f.As] = v
	}
	return out, nil
}

// DecodeField reads one field of an object as it is.
func DecodeField(f *kinds.Field, of map[string]any) (tftypes.Value, error) {
	is, found := of[f.Name]
	if !found || is == nil {
		return Null(&f.Shape), nil
	}
	is, found = partOf(f, is)
	if !found {
		return Null(&f.Shape), nil
	}
	v, err := Decode(&f.Shape, is)
	if err != nil {
		return v, fmt.Errorf("%s: %w", f.As, err)
	}
	return v, nil
}

// partOf takes text apart from the object that can stand in its place.
func partOf(f *kinds.Field, is any) (any, bool) {
	if f.Type != "map" {
		object, isObject := is.(map[string]any)
		if f.Part == "" {
			return is, !isObject || f.Type != "string"
		}
		part, found := object[f.Part]
		return part, isObject && found && part != nil
	}
	items, ok := is.(map[string]any)
	if !ok {
		return is, true
	}
	if f.Part == "" && (f.Of == nil || f.Of.Type != "string") {
		return is, true
	}
	out := map[string]any{}
	for name, one := range items {
		object, isObject := one.(map[string]any)
		if f.Part == "" && !isObject {
			out[name] = one
		} else if part, found := object[f.Part]; f.Part != "" && found {
			out[name] = part
		}
	}
	return out, f.Part == "" || len(out) > 0
}

// Default is the value that the platform takes when the field is left out; null when only the platform knows.
func Default(f *kinds.Field) tftypes.Value {
	var is any
	if f.HasDefault() {
		read := json.NewDecoder(strings.NewReader(string(f.Default)))
		read.UseNumber()
		if read.Decode(&is) == nil && is != nil {
			if v, err := Decode(&f.Shape, is); err == nil {
				return v
			}
		}
	}
	return Null(&f.Shape)
}

func isDefault(f *kinds.Field, v tftypes.Value) bool { return Same(&f.Shape, Default(f), v) }

// Same says whether two values are the same for the platform: a set in another order is, a number that is written in another way, and a letter with its accent
// behind it, since the tools write all text with the two in one.
func Same(s *kinds.Shape, a, b tftypes.Value) bool {
	if a.IsNull() || b.IsNull() {
		return a.IsNull() && b.IsNull()
	}
	if !a.IsFullyKnown() || !b.IsFullyKnown() {
		return false
	}
	x, err := Text(s, a)
	if err != nil {
		return false
	}
	y, err := Text(s, b)
	return err == nil && x == y
}

// Text of a value that is the same for the same value.
func Text(s *kinds.Shape, v tftypes.Value) (string, error) {
	is, err := Encode(s, v)
	if err != nil {
		return "", err
	}
	if s.Type == "any" && s.Nulls {
		is = withDays(is)
	}
	text, err := json.Marshal(sorted(s, is))
	return norm.NFC.String(string(text)), err
}

var dayStart = regexp.MustCompile(`^(\d{4}-\d{2}-\d{2})T00:00:00Z$`)

// withDays: what a file of YAML says as a day without quotes is a moment for `yamldecode`, and a day for the platform.
func withDays(is any) any {
	switch v := is.(type) {
	case string:
		return dayStart.ReplaceAllString(v, "$1")
	case []any:
		for i := range v {
			v[i] = withDays(v[i])
		}
	case map[string]any:
		for name := range v {
			v[name] = withDays(v[name])
		}
	}
	return is
}

// sorted puts sets in order. Fields of an object are in order already where JSON is written.
func sorted(s *kinds.Shape, is any) any {
	switch v := is.(type) {
	case []any:
		if s.Type != "set" {
			return v
		}
		texts := make([]string, len(v))
		for i, one := range v {
			text, _ := json.Marshal(one)
			texts[i] = norm.NFC.String(string(text))
		}
		sort.Strings(texts)
		return slices.Compact(texts)
	}
	return is
}

// Raw is the text of what the platform says, the same for the same value.
func Raw(s *kinds.Shape, is any) string {
	text, _ := json.Marshal(sorted(s, is))
	return norm.NFC.String(string(text))
}
