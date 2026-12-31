package main

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"regexp"
	"syscall"
	"time"
)

var titleTag = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)

var fetcher = &http.Client{Timeout: 5 * time.Second}

// preview shows the title of a page that somebody links to.
func (s *server) preview(w http.ResponseWriter, r *http.Request) {
	if s.member(r) == nil {
		http.Error(w, "sign in first", http.StatusUnauthorized)
		return
	}
	answer, err := fetcher.Get(r.URL.Query().Get("url"))
	if err != nil {
		http.Error(w, "the page does not answer", http.StatusBadGateway)
		return
	}
	defer answer.Body.Close()
	page, _ := io.ReadAll(io.LimitReader(answer.Body, 1<<18))
	title := titleTag.FindSubmatch(page)
	if title == nil {
		send(w, map[string]string{"title": "", "begins": string(page[:min(len(page), 200)])})
		return
	}
	send(w, map[string]string{"title": string(title[1])})
}

var errInside = errors.New("not an address of the internet")

// outside reaches the internet and nothing in our own network, whatever a name turns out to be.
var outside = &http.Client{
	Timeout: 5 * time.Second,
	Transport: &http.Transport{
		DialContext: (&net.Dialer{
			Timeout: 3 * time.Second,
			Control: func(_, address string, _ syscall.RawConn) error {
				host, _, err := net.SplitHostPort(address)
				ip := net.ParseIP(host)
				if err != nil || ip == nil || !ip.IsGlobalUnicast() || ip.IsPrivate() {
					return errInside
				}
				return nil
			},
		}).DialContext,
	},
}

// clubNews reads the news of another club, whose address a member typed.
func (s *server) clubNews(w http.ResponseWriter, r *http.Request) {
	if s.member(r) == nil {
		http.Error(w, "sign in first", http.StatusUnauthorized)
		return
	}
	answer, err := outside.Get(r.URL.Query().Get("feed"))
	if err != nil {
		http.Error(w, "the club does not answer", http.StatusBadGateway)
		return
	}
	defer answer.Body.Close()
	var news []struct{ Title, Link string }
	if json.NewDecoder(io.LimitReader(answer.Body, 1<<20)).Decode(&news) != nil {
		http.Error(w, "this is no list of news", http.StatusBadGateway)
		return
	}
	send(w, news)
}
