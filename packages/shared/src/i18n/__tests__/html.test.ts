/**
 * FND-08 step 5a: `tHtml` escapes interpolation values for text that becomes
 * HTML (emails, server-rendered pages), and keeps the locale string's own markup.
 */
import { describe, expect, it } from "bun:test";
import i18next from "i18next";
import { escapeHtml, tHtml } from "../html";
import { i18nInitOptions, setupI18n } from "../setupI18n";

const IMG = "<img src=x onerror=alert(1)>";

/** An instance with the app's options (escapeValue: false) and test strings. */
function instance() {
  const i18n = i18next.createInstance();
  i18n.init({
    ...i18nInitOptions(),
    resources: {
      en: {
        translation: {
          "web.test.invited": "{{name}} invited you to {{org}}",
          "web.test.bold": "<strong>{{name}}</strong> joined",
          "web.test.attr": '<a title="{{title}}" href="/o/{{slug}}">open</a>',
          "web.test.nested": "Hello {{user.name}}",
          "web.test.seats_one": "{{count}} seat for {{name}}",
          "web.test.seats_other": "{{count}} seats for {{name}}",
          "web.test.role_admin": "{{name}} is an admin",
          "web.test.role": "{{name}} has a role",
        },
      },
    },
  });
  return i18n;
}

describe("escapeHtml", () => {
  it("escapes the five HTML-significant characters and nothing else", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
    expect(escapeHtml("Plain words, émoji 🎉 and العربية")).toBe("Plain words, émoji 🎉 and العربية");
    expect(escapeHtml("&amp;")).toBe("&amp;amp;");
  });
});

describe("tHtml", () => {
  const i18n = instance();
  const t = i18n.t.bind(i18n);

  it("escapes an img tag value, so no tag survives", () => {
    const out = tHtml(t, "web.test.invited", { name: IMG, org: "Acme" });
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(out).not.toContain("<img");
    expect(out).toBe("&lt;img src=x onerror=alert(1)&gt; invited you to Acme");
  });

  it("plain t() would have inserted the tag unescaped (escapeValue is false)", () => {
    expect(t("web.test.invited", { name: IMG, org: "Acme" })).toContain("<img");
  });

  it("leaves a value without special characters unchanged", () => {
    expect(tHtml(t, "web.test.invited", { name: "Dana", org: "Acme Ltd" })).toBe("Dana invited you to Acme Ltd");
    expect(tHtml(t, "web.test.invited", { name: "Zoë 🎉", org: "株式会社" })).toBe("Zoë 🎉 invited you to 株式会社");
  });

  it("keeps the locale string's own markup", () => {
    expect(tHtml(t, "web.test.bold", { name: IMG })).toBe("<strong>&lt;img src=x onerror=alert(1)&gt;</strong> joined");
  });

  it("escapes quotes, so a value cannot leave an attribute", () => {
    const out = tHtml(t, "web.test.attr", { title: '" onmouseover="alert(1)', slug: "a'b" });
    expect(out).toBe('<a title="&quot; onmouseover=&quot;alert(1)" href="/o/a&#39;b">open</a>');
  });

  it("escapes nested values and keeps count, so plural forms still work", () => {
    expect(tHtml(t, "web.test.nested", { user: { name: "<b>x</b>" } })).toBe("Hello &lt;b&gt;x&lt;/b&gt;");
    expect(tHtml(t, "web.test.seats", { count: 1, name: "<i>" })).toBe("1 seat for &lt;i&gt;");
    expect(tHtml(t, "web.test.seats", { count: 3, name: "<i>" })).toBe("3 seats for &lt;i&gt;");
  });

  it("passes context through unescaped, so it still picks the string", () => {
    expect(tHtml(t, "web.test.role", { context: "admin", name: "<x>" })).toBe("&lt;x&gt; is an admin");
  });

  it("never escapes twice, even when the instance escapes values itself", () => {
    const escaping = i18next.createInstance();
    escaping.init({
      ...i18nInitOptions(),
      interpolation: { escapeValue: true },
      resources: { en: { translation: { "web.test.invited": "{{name}} invited you" } } },
    });
    expect(tHtml(escaping.t.bind(escaping), "web.test.invited", { name: "<b>&" })).toBe("&lt;b&gt;&amp; invited you");
  });

  it("handles missing params, null, numbers, booleans, arrays and a cyclic object", () => {
    expect(tHtml(t, "web.test.invited")).toBe("{{name}} invited you to {{org}}");
    expect(tHtml(t, "web.test.invited", { name: null, org: 42 })).toBe(" invited you to 42");
    const cyclic: Record<string, unknown> = { name: "<c>" };
    cyclic.self = cyclic;
    expect(tHtml(t, "web.test.nested", { user: cyclic })).toBe("Hello &lt;c&gt;");
    expect(tHtml(t, "web.test.invited", { name: ["<a>", "b"], org: true })).toBe("&lt;a&gt;,b invited you to true");
  });

  it("works with the repository's setupI18n and en.json", () => {
    const app = setupI18n();
    expect(tHtml(app.t.bind(app), "common.cancel", { name: IMG })).toBe("Cancel");
  });
});
