package main

import (
	"bufio"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// gateway is the workspace's proxy: it lets `open.example.test` through to a server of the test.
func gateway(t *testing.T, to string) *network {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go serve(l, func(c net.Conn) {
		in := bufio.NewReader(c)
		req, err := http.ReadRequest(in)
		if err != nil {
			c.Close()
			return
		}
		if req.Header.Get("Proxy-Authorization") != "Basic dTpw" {
			_, _ = io.WriteString(c, "HTTP/1.1 407 Who are you\r\n\r\n")
			c.Close()
			return
		}
		if strings.HasPrefix(req.Host, "wiki.company.test:") {
			_, _ = io.WriteString(c, "HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: system_closed\r\nX-Nexgile-Egress-Note: "+url.PathEscape(systemClosed)+"\r\n\r\n")
			c.Close()
			return
		}
		if !strings.HasPrefix(req.Host, "open.example.test:") {
			_, _ = io.WriteString(c, "HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: not_allowed\r\n\r\n")
			c.Close()
			return
		}
		out, err := net.Dial("tcp", to)
		if err != nil {
			c.Close()
			return
		}
		_, _ = io.WriteString(c, "HTTP/1.1 200 OK\r\n\r\n")
		join(c, out)
	})
	p, err := newProxy("http://u:p@" + l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	return &network{names: newNames(), proxy: p}
}

const systemClosed = "wiki.company.test is not open for this workspace. Ask Zoë Admin, who can open it under Settings, Network access."

func ask(t *testing.T, n *network, f func(net.Conn), request string) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go serve(l, f)
	c, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_, _ = io.WriteString(c, request)
	_ = closeWrite(c)
	b, _ := io.ReadAll(c)
	return string(b)
}

func TestDockerIsToldWhyAHostIsRefused(t *testing.T) {
	registry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, r.Method+" "+r.URL.String()+" "+r.Header.Get("Proxy-Connection"))
	}))
	defer registry.Close()
	n := gateway(t, registry.Listener.Addr().String())
	var refused []refusal
	n.onRefused = func(r *refusal) { refused = append(refused, *r) }

	got := ask(t, n, n.saidProxy, "CONNECT closed.example.test:443 HTTP/1.1\r\nHost: closed.example.test:443\r\n\r\n")
	const sentence = "closed.example.test is not among the hosts that this workspace may reach. An Owner or Admin can allow it under Settings, Network access."
	if !strings.HasPrefix(got, "HTTP/1.1 403 "+sentence+"\r\n") {
		t.Fatalf("%q", got)
	}
	if len(refused) != 1 || refused[0].Host != "closed.example.test" || refused[0].Port != 443 {
		t.Fatalf("%+v", refused)
	}
	if got = ask(t, n, n.saidProxy, "CONNECT open.example.test:443 HTTP/1.1\r\nHost: open.example.test:443\r\n\r\nGET /v2/ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"); !strings.Contains(got, "GET /v2/") {
		t.Fatalf("through the tunnel: %q", got)
	}
	if got = ask(t, n, n.saidProxy, "GET http://open.example.test/v2/ HTTP/1.1\r\nHost: open.example.test\r\nProxy-Connection: keep-alive\r\n\r\n"); !strings.HasSuffix(got, "GET /v2/ ") {
		t.Fatalf("without encryption: %q", got)
	}
	if got = ask(t, n, n.saidProxy, "GET http://closed.example.test/v2/ HTTP/1.1\r\nHost: closed.example.test\r\n\r\n"); !strings.Contains(got, sentence) {
		t.Fatalf("without encryption, refused: %q", got)
	}
	if got = ask(t, n, n.saidProxy, "CONNECT open.example.test:0 HTTP/1.1\r\nHost: open.example.test:0\r\n\r\n"); !strings.HasPrefix(got, "HTTP/1.1 400 ") {
		t.Fatalf("no port: %q", got)
	}
	if got = ask(t, n, n.saidProxy, "nonsense\r\n\r\n"); got != "" {
		t.Fatalf("nonsense: %q", got)
	}
	no := refused[0]
	if got = ask(t, n, func(c net.Conn) { refuseWeb(c, &no) }, "GET / HTTP/1.1\r\nHost: closed.example.test\r\n\r\n"); !strings.Contains(got, sentence) || !strings.HasPrefix(got, "HTTP/1.1 403 ") {
		t.Fatalf("a program in a container: %q", got)
	}
}

// The workspace's proxy knows more than the engine: whom to ask for a system of the company's network.
func TestTheProxysOwnSentenceIsPassedOn(t *testing.T) {
	n := gateway(t, "")
	for _, request := range []string{"CONNECT wiki.company.test:443 HTTP/1.1\r\nHost: wiki.company.test:443\r\n\r\n", "GET http://wiki.company.test/ HTTP/1.1\r\nHost: wiki.company.test\r\n\r\n"} {
		if got := ask(t, n, n.saidProxy, request); !strings.HasPrefix(got, "HTTP/1.1 403 "+systemClosed+"\r\n") {
			t.Errorf("%q", got)
		}
	}
	for _, header := range []string{"", "%zz", "two%0D%0Alines", strings.Repeat("a", 1001)} {
		if got := noteOf(header); got != "" {
			t.Errorf("%q was taken as %q", header, got)
		}
	}
}

func TestTheProxyMustBeOne(t *testing.T) {
	for _, raw := range []string{"", "socks5://x:1", "https://x:1", "http://", "::"} {
		if _, err := newProxy(raw); err == nil {
			t.Errorf("%q was taken", raw)
		}
	}
	for reason, says := range map[string]string{"": "is not among the hosts", "private_address": "leads to a private address", "limit": "(503 limit)"} {
		if got := (&refusal{Host: "a.test", Port: 443, Status: 503, Reason: reason}).Error(); !strings.Contains(got, says) {
			t.Errorf("%q: %q", reason, got)
		}
	}
}
