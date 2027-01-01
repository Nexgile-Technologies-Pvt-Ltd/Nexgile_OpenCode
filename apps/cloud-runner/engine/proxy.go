package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// proxy is the workspace's own way out: the same HTTP proxy, with the same rules, that every command of the workspace has.
// The machine has no other.
type proxy struct {
	address string
	auth    string
}

func newProxy(raw string) (*proxy, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "http" || u.Host == "" {
		return nil, errors.New("the proxy is not an http:// address")
	}
	p := &proxy{address: u.Host}
	if u.User != nil {
		password, _ := u.User.Password()
		p.auth = "Basic " + base64.StdEncoding.EncodeToString([]byte(u.User.Username()+":"+password))
	}
	return p, nil
}

// refusal is the proxy's "no", with its reason (X-Nexgile-Egress-Reason) and its sentence for the person (X-Nexgile-Egress-Note) when it gave them.
type refusal struct {
	Host   string `json:"host"`
	Port   uint16 `json:"port"`
	Status int    `json:"status"`
	Reason string `json:"reason,omitempty"`
	Note   string `json:"note,omitempty"`
}

// Error says it to the person, who reads it as the reason why an image could not be pulled.
func (r *refusal) Error() string {
	if r.Note != "" {
		return r.Note
	}
	switch r.Reason {
	case "not_allowed", "":
		return r.Host + " is not among the hosts that this workspace may reach. An Owner or Admin can allow it under Settings, Network access."
	case "private_address":
		return r.Host + " leads to a private address, which containers of a workspace cannot reach."
	}
	return fmt.Sprintf("The workspace's network gateway refused %s:%d (%d %s).", r.Host, r.Port, r.Status, r.Reason)
}

// noteOf reads the sentence as the proxy writes it: one line, percent-encoded.
func noteOf(header string) string {
	note, err := url.PathUnescape(header)
	if err != nil || len(note) > 1000 || strings.ContainsFunc(note, unicode.IsControl) {
		return ""
	}
	return note
}

const dialTimeout = 30 * time.Second

// dial opens a connection to host:port through the proxy.
func (p *proxy) dial(ctx context.Context, host string, port uint16) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, dialTimeout)
	defer cancel()
	var d net.Dialer
	c, err := d.DialContext(ctx, "tcp", p.address)
	if err != nil {
		return nil, err
	}
	deadline, _ := ctx.Deadline()
	_ = c.SetDeadline(deadline)
	target := net.JoinHostPort(host, strconv.Itoa(int(port)))
	head := "CONNECT " + target + " HTTP/1.1\r\nHost: " + target + "\r\n"
	if p.auth != "" {
		head += "Proxy-Authorization: " + p.auth + "\r\n"
	}
	if _, err := io.WriteString(c, head+"\r\n"); err != nil {
		c.Close()
		return nil, err
	}
	reader := bufio.NewReaderSize(c, 4096)
	res, err := http.ReadResponse(reader, &http.Request{Method: http.MethodConnect})
	if err != nil {
		c.Close()
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		c.Close()
		return nil, &refusal{Host: host, Port: port, Status: res.StatusCode, Reason: res.Header.Get("X-Nexgile-Egress-Reason"), Note: noteOf(res.Header.Get("X-Nexgile-Egress-Note"))}
	}
	_ = c.SetDeadline(time.Time{})
	if n := reader.Buffered(); n > 0 {
		rest, _ := reader.Peek(n)
		return &prefixed{Conn: c, rest: append([]byte(nil), rest...)}, nil
	}
	return c, nil
}

// prefixed gives back first what was read too far.
type prefixed struct {
	net.Conn
	rest []byte
}

func (p *prefixed) Read(b []byte) (int, error) {
	if len(p.rest) > 0 {
		n := copy(b, p.rest)
		p.rest = p.rest[n:]
		return n, nil
	}
	return p.Conn.Read(b)
}

func (p *prefixed) CloseWrite() error { return closeWrite(p.Conn) }

func closeWrite(c io.Closer) error {
	if w, ok := c.(interface{ CloseWrite() error }); ok {
		return w.CloseWrite()
	}
	return c.Close()
}

// join passes bytes both ways until both ends are done; each end hears when the other one has no more to say.
func join(a, b net.Conn) {
	done := make(chan struct{}, 2)
	pass := func(to, from net.Conn) {
		_, err := io.Copy(to, from)
		if err != nil {
			to.Close()
			from.Close()
		} else {
			_ = closeWrite(to)
		}
		done <- struct{}{}
	}
	go pass(a, b)
	go pass(b, a)
	<-done
	<-done
	a.Close()
	b.Close()
}
