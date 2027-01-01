package provider

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	readschema "github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
)

type described interface {
	GetMarkdownDescription() string
	IsRequired() bool
	IsOptional() bool
	IsComputed() bool
	IsSensitive() bool
}

const docs = "../../docs"

var bulletOf = regexp.MustCompile("^( *)- `([a-z_0-9]+)` \\(([^)]*)\\) (.*)$")

// linesOf a page: `Required email`, `Optional policy.steps.name` and so on, with the words behind.
func linesOf(t *testing.T, path string) map[string]string {
	t.Helper()
	text, err := os.ReadFile(filepath.Join(docs, path))
	if err != nil {
		t.Fatal(err)
	}
	out, section, above := map[string]string{}, "", []string{}
	for line := range strings.Lines(string(text)) {
		line = strings.TrimRight(line, "\n")
		if title, found := strings.CutPrefix(line, "### "); found {
			section = title
		}
		m := bulletOf.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		above = append(above[:len(m[1])/2], m[2])
		out[section+" "+strings.Join(above, ".")] = m[4]
	}
	return out
}

func sectionOf(a described) string {
	switch {
	case a.IsRequired():
		return "Required"
	case a.IsOptional():
		return "Optional"
	default:
		return "Read-Only"
	}
}

func insideOf(a described) map[string]described {
	out := map[string]described{}
	add := func(from map[string]schema.Attribute) {
		for as, f := range from {
			out[as] = f
		}
	}
	read := func(from map[string]readschema.Attribute) {
		for as, f := range from {
			out[as] = f
		}
	}
	switch n := a.(type) {
	case schema.SingleNestedAttribute:
		add(n.Attributes)
	case schema.ListNestedAttribute:
		add(n.NestedObject.Attributes)
	case schema.MapNestedAttribute:
		add(n.NestedObject.Attributes)
	case readschema.SingleNestedAttribute:
		read(n.Attributes)
	case readschema.ListNestedAttribute:
		read(n.NestedObject.Attributes)
	case readschema.MapNestedAttribute:
		read(n.NestedObject.Attributes)
	}
	return out
}

func walk(section string, above string, attributes map[string]described, out map[string]string) {
	for as, a := range attributes {
		in := section
		if in == "" {
			in = sectionOf(a)
		}
		out[in+" "+above+as] = a.GetMarkdownDescription()
		walk(in, above+as+".", insideOf(a), out)
	}
}

func compare(t *testing.T, path string, attributes map[string]described) {
	t.Helper()
	page, provider := linesOf(t, path), map[string]string{}
	walk("", "", attributes, provider)
	for name, words := range provider {
		said, found := page[name]
		if !found && strings.Contains(name, endUnseen+".") {
			// its words say that it is as the one whose name it has
			continue
		} else if !found {
			t.Errorf("%s says nothing about %s", path, name)
		} else if words != said {
			t.Errorf("%s, %s:\n  the page:     %s\n  the provider: %s", path, name, said, words)
		}
	}
	for name := range page {
		if _, found := provider[name]; !found {
			t.Errorf("%s has %s, which is no attribute", path, name)
		}
	}
}

// The pages are written from the list of kinds; whoever reads one finds there what the provider has, in the same words, and nothing else.
func TestPagesSayWhatTheProviderHas(t *testing.T) {
	ctx, made := context.Background(), New("test")()
	there := []string{}
	for _, make := range made.Resources(ctx) {
		r := make()
		var name resource.MetadataResponse
		var has resource.SchemaResponse
		r.Metadata(ctx, resource.MetadataRequest{ProviderTypeName: "nexgile"}, &name)
		r.Schema(ctx, resource.SchemaRequest{}, &has)
		attributes := map[string]described{}
		for as, a := range has.Schema.Attributes {
			attributes[as] = a
			if a.IsSensitive() && !a.IsWriteOnly() && has.Schema.Attributes[as+endUnseen] == nil {
				t.Errorf("%s.%s is secret and has no %s", name.TypeName, as, as+endUnseen)
			}
		}
		path := "resources/" + strings.TrimPrefix(name.TypeName, "nexgile_") + ".md"
		there = append(there, path)
		compare(t, path, attributes)
	}
	for _, make := range made.DataSources(ctx) {
		d := make()
		var name datasource.MetadataResponse
		var has datasource.SchemaResponse
		d.Metadata(ctx, datasource.MetadataRequest{ProviderTypeName: "nexgile"}, &name)
		d.Schema(ctx, datasource.SchemaRequest{}, &has)
		attributes := map[string]described{}
		for as, a := range has.Schema.Attributes {
			attributes[as] = a
		}
		path := "data-sources/" + strings.TrimPrefix(name.TypeName, "nexgile_") + ".md"
		there = append(there, path)
		compare(t, path, attributes)
	}
	pages, _ := filepath.Glob(docs + "/*/*.md")
	if len(pages) != len(there) {
		t.Errorf("%d pages for %d resources and data sources", len(pages), len(there))
	}
	for _, path := range pages {
		if in, _ := filepath.Rel(docs, path); !slices.Contains(there, filepath.ToSlash(in)) {
			t.Errorf("%s is the page of nothing", path)
		}
	}
}
