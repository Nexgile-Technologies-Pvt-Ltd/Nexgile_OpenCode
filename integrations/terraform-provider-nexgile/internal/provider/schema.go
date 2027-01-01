package provider

import (
	"slices"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/attr"
	datasource "github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// Attributes that every resource of a sort has, beside the fields of its kind.
const (
	attrID      = "id"
	attrCleared = "cleared"
	attrKeep    = "keep_on_destroy"
	// behind the name of a secret: the same, which stands in no state and no plan
	endUnseen  = "_wo"
	endVersion = "_wo_version"
)

func elementType(s *kinds.Shape) attr.Type {
	switch s.Type {
	case "string":
		return types.StringType
	case "bool":
		return types.BoolType
	case "int":
		return types.Int64Type
	case "number":
		return types.NumberType
	case "list":
		return types.ListType{ElemType: elementType(s.Of)}
	case "map":
		return types.MapType{ElemType: elementType(s.Of)}
	}
	panic("no element of a list or a map has the shape " + s.Type)
}

// how an attribute stands in a resource.
type how struct {
	required, computed, sensitive, unseen bool
}

func attribute(f *kinds.Field, h how) schema.Attribute {
	words := f.Whole()
	optional := !h.required
	switch f.Type {
	case "string":
		return schema.StringAttribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen}
	case "bool":
		return schema.BoolAttribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen}
	case "int":
		return schema.Int64Attribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen}
	case "number":
		return schema.NumberAttribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen}
	case "any":
		return schema.DynamicAttribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen}
	case "object":
		return schema.SingleNestedAttribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen, Attributes: inside(f.Fields, h.unseen)}
	case "set":
		if h.unseen {
			panic("a set cannot be hidden from the state: " + f.As)
		}
		return schema.SetAttribute{MarkdownDescription: words, ElementType: elementType(f.Of), Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive}
	case "list":
		if f.Of.Type == "object" {
			return schema.ListNestedAttribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen, NestedObject: schema.NestedAttributeObject{Attributes: inside(f.Of.Fields, h.unseen)}}
		}
		return schema.ListAttribute{MarkdownDescription: words, ElementType: elementType(f.Of), Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen}
	case "map":
		if f.Of.Type == "object" {
			return schema.MapNestedAttribute{MarkdownDescription: words, Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen, NestedObject: schema.NestedAttributeObject{Attributes: inside(f.Of.Fields, h.unseen)}}
		}
		return schema.MapAttribute{MarkdownDescription: words, ElementType: elementType(f.Of), Required: h.required, Optional: optional, Computed: h.computed, Sensitive: h.sensitive, WriteOnly: h.unseen}
	}
	panic("a shape that nobody knows: " + f.Type)
}

// inside are the fields of an object. What is left out is what the platform takes then, and is left out in the state too.
func inside(fields []*kinds.Field, unseen bool) map[string]schema.Attribute {
	out := make(map[string]schema.Attribute, len(fields))
	for _, f := range fields {
		out[f.As] = attribute(f, how{required: f.Required, unseen: unseen})
	}
	return out
}

// keyOutside is the key of a kind that is none of its fields, such as the repository of its review.
func keyOutside(k *kinds.Kind) string {
	if k.Key != nil && !k.One && k.Key.OfAbout() != "" {
		return k.Key.As
	}
	return ""
}

// clearable are the fields that can be nothing at all.
func clearable(k *kinds.Kind) []string {
	names := []string{}
	for _, f := range k.Fields {
		if f.Nullable && !f.WriteOnly {
			names = append(names, f.As)
		}
	}
	return names
}

// attributes of the resource of a kind.
//
// What a file makes has, for everything it leaves out, what the platform takes then. What the platform has from the start stays as it is where a file says
// nothing about it.
func attributes(k *kinds.Kind) map[string]schema.Attribute {
	out := map[string]schema.Attribute{}
	for _, f := range k.Fields {
		if f.WriteOnly {
			out[f.As] = attribute(f, how{sensitive: f.Secret})
			if f.Secret {
				unseen := *f
				unseen.Words, unseen.More = kinds.Beside("unseen", "name", f.As), ""
				out[f.As+endUnseen] = attribute(&unseen, how{unseen: true})
				out[f.As+endVersion] = schema.Int64Attribute{Optional: true, MarkdownDescription: kinds.Beside("version", "name", f.As)}
			}
			continue
		}
		switch {
		case !k.CanMake():
			out[f.As] = attribute(f, how{computed: true})
		case f.Required:
			out[f.As] = attribute(f, how{required: true})
		default:
			out[f.As] = attribute(f, how{computed: !f.Nullable || !isNothing(f)})
		}
	}
	id := schema.StringAttribute{Computed: true, MarkdownDescription: kinds.Beside("id")}
	if !k.CanMake() {
		out[attrKeep] = schema.BoolAttribute{Optional: true, MarkdownDescription: kinds.Beside("keep")}
		if names := clearable(k); len(names) > 0 {
			out[attrCleared] = schema.SetAttribute{Optional: true, ElementType: types.StringType, MarkdownDescription: kinds.Beside("cleared", "names", quoted(names))}
		}
		if !k.One {
			id.Optional = true
			id.MarkdownDescription = kinds.Beside("idOrKey", "key", k.Key.As)
			if as := keyOutside(k); as != "" {
				out[as] = schema.StringAttribute{Optional: true, Computed: true, MarkdownDescription: kinds.Beside("key")}
			}
		}
	}
	out[attrID] = id
	return out
}

func isNothing(f *kinds.Field) bool { return !f.HasDefault() || string(f.Default) == "null" }

func quoted(names []string) string {
	sorted := slices.Sorted(slices.Values(names))
	for i, n := range sorted {
		sorted[i] = "`" + n + "`"
	}
	last := len(sorted) - 1
	if last < 1 {
		return strings.Join(sorted, "")
	}
	return strings.Join(sorted[:last], ", ") + " and " + sorted[last]
}

// reading gives the attributes of a data source: the same, and nobody sets them.
func reading(fields []*kinds.Field) map[string]datasource.Attribute {
	out := map[string]datasource.Attribute{}
	for _, f := range fields {
		if f.WriteOnly {
			continue
		}
		words := f.Words
		switch f.Type {
		case "string":
			out[f.As] = datasource.StringAttribute{Computed: true, MarkdownDescription: words}
		case "bool":
			out[f.As] = datasource.BoolAttribute{Computed: true, MarkdownDescription: words}
		case "int":
			out[f.As] = datasource.Int64Attribute{Computed: true, MarkdownDescription: words}
		case "number":
			out[f.As] = datasource.NumberAttribute{Computed: true, MarkdownDescription: words}
		case "any":
			out[f.As] = datasource.DynamicAttribute{Computed: true, MarkdownDescription: words}
		case "object":
			out[f.As] = datasource.SingleNestedAttribute{Computed: true, MarkdownDescription: words, Attributes: reading(f.Fields)}
		case "set":
			out[f.As] = datasource.SetAttribute{Computed: true, MarkdownDescription: words, ElementType: elementType(f.Of)}
		case "list":
			if f.Of.Type == "object" {
				out[f.As] = datasource.ListNestedAttribute{Computed: true, MarkdownDescription: words, NestedObject: datasource.NestedAttributeObject{Attributes: reading(f.Of.Fields)}}
			} else {
				out[f.As] = datasource.ListAttribute{Computed: true, MarkdownDescription: words, ElementType: elementType(f.Of)}
			}
		case "map":
			if f.Of.Type == "object" {
				out[f.As] = datasource.MapNestedAttribute{Computed: true, MarkdownDescription: words, NestedObject: datasource.NestedAttributeObject{Attributes: reading(f.Of.Fields)}}
			} else {
				out[f.As] = datasource.MapAttribute{Computed: true, MarkdownDescription: words, ElementType: elementType(f.Of)}
			}
		}
	}
	return out
}
