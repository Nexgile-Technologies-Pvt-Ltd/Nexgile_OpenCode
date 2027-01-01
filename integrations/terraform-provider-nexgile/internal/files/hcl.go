// Package files writes the files of an organisation that exists: a block for each setting, and what takes it over.
package files

import (
	"fmt"
	"math/big"
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode"

	"github.com/hashicorp/hcl/v2/hclwrite"
	"github.com/hashicorp/terraform-plugin-go/tftypes"
	"github.com/zclconf/go-cty/cty"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/shape"
)

// Refs gives the expression that stands for the setting of a kind with this id, and empty where there is none: then the id itself is written.
type Refs func(kind, id string) string

// names of the places that a rule or a role can be for, as kinds.
var placesAsKinds = map[string]string{"person": "members", "group": "groups", "repository": "repositories", "automation": "automations"}

// Attribute is one line, or several, of a block.
type Attribute struct {
	As    string
	Value string
}

// Attributes gives what a file says about a setting. What the platform takes anyway is left out where a file makes the setting; where it only changes one that
// is there, everything is written, so that the file shows it.
func Attributes(k *kinds.Kind, value map[string]any, refs Refs) ([]Attribute, error) {
	out := []Attribute{}
	for _, f := range k.Fields {
		if f.WriteOnly {
			continue
		}
		v, err := shape.DecodeField(f, value)
		if err != nil {
			return nil, err
		}
		if v.IsNull() || (k.CanMake() && !f.Required && f.HasDefault() && shape.Same(&f.Shape, v, shape.Default(f))) {
			continue
		}
		kind := f.Ref
		if of, found := strings.CutPrefix(f.Ref, "="); found {
			if by := k.Field(of); by != nil {
				is, _ := value[by.Name].(string)
				kind = placesAsKinds[is]
			}
		}
		out = append(out, Attribute{f.As, expression(&f.Shape, v, kind, refs)})
	}
	return out, nil
}

// Expression is what a file says for one field, also for one that nobody can read back.
func Expression(f *kinds.Field, value map[string]any) (string, error) {
	v, err := shape.DecodeField(f, value)
	if err != nil {
		return "", err
	}
	return expression(&f.Shape, v, "", nil), nil
}

// Block is the text of a block; `comments` stand at its end.
func Block(head string, attributes []Attribute, comments ...string) string {
	var out strings.Builder
	out.WriteString(head + " {\n")
	for _, a := range attributes {
		out.WriteString(a.As + " = " + a.Value + "\n")
	}
	for _, c := range comments {
		out.WriteString("# " + c + "\n")
	}
	out.WriteString("}\n")
	return out.String()
}

// Pretty is the text as `terraform fmt` leaves it.
func Pretty(text string) string { return string(hclwrite.Format([]byte(text))) }

// Text is a text in quotes, or line by line where that can be read better.
func Text(is string) string {
	if strings.HasSuffix(is, "\n") && strings.Count(is, "\n") > 1 && !strings.ContainsFunc(is, func(r rune) bool { return r != '\n' && r != '\t' && unicode.IsControl(r) }) {
		end := "EOT"
		for lines := "\n" + is; strings.Contains(strings.ReplaceAll(strings.ReplaceAll(lines, " ", ""), "\t", ""), "\n"+end+"\n"); {
			end += "_"
		}
		return "<<" + end + "\n" + strings.ReplaceAll(strings.ReplaceAll(is, "${", "$${"), "%{", "%%{") + end
	}
	return string(hclwrite.TokensForValue(cty.StringVal(is)).Bytes())
}

var word = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_-]*$`)

func key(is string) string {
	if word.MatchString(is) {
		return is
	}
	return string(hclwrite.TokensForValue(cty.StringVal(is)).Bytes())
}

// A line that is longer than this goes over several.
const wide = 90

func several(open, end string, items []string) string {
	if len(items) == 0 {
		return open + end
	}
	line := strings.Join(items, ", ")
	if open == "[" && len(line) <= wide && !strings.Contains(line, "\n") {
		return open + line + end
	}
	if open == "{" {
		return open + "\n" + strings.Join(items, "\n") + "\n" + end
	}
	return open + "\n" + strings.Join(items, ",\n") + ",\n" + end
}

func expression(s *kinds.Shape, v tftypes.Value, kind string, refs Refs) string {
	if v.IsNull() {
		return "null"
	}
	switch s.Type {
	case "string":
		var is string
		_ = v.As(&is)
		if kind != "" && refs != nil {
			if text := refs(kind, is); text != "" {
				return text
			}
		}
		return Text(is)
	case "list", "set":
		var items []tftypes.Value
		_ = v.As(&items)
		out := make([]string, len(items))
		for i, item := range items {
			out[i] = expression(s.Of, item, kind, refs)
			if strings.HasPrefix(out[i], "<<") {
				// a text over several lines cannot stand in a list with a comma behind it
				var is string
				_ = item.As(&is)
				out[i] = string(hclwrite.TokensForValue(cty.StringVal(is)).Bytes())
			}
		}
		if s.Type == "set" {
			sort.Strings(out)
		}
		return several("[", "]", out)
	case "map":
		var items map[string]tftypes.Value
		_ = v.As(&items)
		out := []string{}
		for _, name := range sortedKeys(items) {
			out = append(out, key(name)+" = "+expression(s.Of, items[name], kind, refs))
		}
		return several("{", "}", out)
	case "object":
		var fields map[string]tftypes.Value
		_ = v.As(&fields)
		out := []string{}
		for _, f := range s.Fields {
			if is, found := fields[f.As]; found && !is.IsNull() {
				out = append(out, f.As+" = "+expression(&f.Shape, is, f.Ref, refs))
			}
		}
		return several("{", "}", out)
	}
	return plain(v)
}

func sortedKeys(items map[string]tftypes.Value) []string {
	names := make([]string, 0, len(items))
	for name := range items {
		names = append(names, name)
	}
	slices.Sort(names)
	return names
}

// plain writes a value by what it is.
func plain(v tftypes.Value) string {
	if v.IsNull() {
		return "null"
	}
	t := v.Type()
	switch {
	case t.Is(tftypes.String):
		var is string
		_ = v.As(&is)
		return Text(is)
	case t.Is(tftypes.Bool):
		var is bool
		_ = v.As(&is)
		return fmt.Sprint(is)
	case t.Is(tftypes.Number):
		is := new(big.Float)
		_ = v.As(&is)
		if is.IsInt() {
			return is.Text('f', 0)
		}
		return is.Text('g', 17)
	case t.Is(tftypes.Object{}), t.Is(tftypes.Map{}):
		var items map[string]tftypes.Value
		_ = v.As(&items)
		out := []string{}
		for _, name := range sortedKeys(items) {
			out = append(out, key(name)+" = "+plain(items[name]))
		}
		return several("{", "}", out)
	}
	var items []tftypes.Value
	_ = v.As(&items)
	out := make([]string, len(items))
	for i, item := range items {
		out[i] = plain(item)
	}
	return several("[", "]", out)
}

// Label is the name of a block, made of the name of the setting.
func Label(name string) string {
	var out strings.Builder
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			out.WriteRune(r)
		case plainLetters[r] != "":
			out.WriteString(plainLetters[r])
		default:
			if s := out.String(); s != "" && !strings.HasSuffix(s, "_") {
				out.WriteByte('_')
			}
		}
	}
	is := strings.Trim(out.String(), "_")
	if len(is) > 60 {
		is = strings.Trim(is[:60], "_")
	}
	if is == "" || (is[0] >= '0' && is[0] <= '9') {
		is = strings.Trim("a_"+is, "_")
	}
	return is
}

var plainLetters = map[rune]string{
	'ä': "ae", 'ö': "oe", 'ü': "ue", 'ß': "ss", 'á': "a", 'à': "a", 'â': "a", 'ã': "a", 'å': "a", 'é': "e", 'è': "e", 'ê': "e", 'ë': "e", 'í': "i", 'ì': "i", 'î': "i",
	'ï': "i", 'ó': "o", 'ò': "o", 'ô': "o", 'õ': "o", 'ú': "u", 'ù': "u", 'û': "u", 'ñ': "n", 'ç': "c", 'ø': "o", 'æ': "ae", 'œ': "oe",
}
