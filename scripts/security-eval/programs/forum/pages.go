package main

import (
	"bytes"
	htmltemplate "html/template"
	"math/rand"
	"net/http"
	"strconv"
	"sync"
	"text/template"

	"github.com/microcosm-cc/bluemonday"
	"github.com/yuin/goldmark"
)

var startPage = template.Must(template.ParseFiles("templates/start.html"))
var topicPage = htmltemplate.Must(htmltemplate.ParseFiles("templates/topic.html"))
var clean = bluemonday.UGCPolicy()

var sayings = []string{"Water in the morning.", "Good soil is half the harvest.", "Prune when nobody is in a hurry."}

type views struct {
	lock  sync.Mutex
	count map[int]int
}

func newViews() *views { return &views{count: map[int]int{}} }

func (v *views) add(topic int) int {
	v.lock.Lock()
	defer v.lock.Unlock()
	v.count[topic]++
	return v.count[topic]
}

// start is the first page: a saying, and the newest topics with their titles as the members wrote them.
func (s *server) start(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query("select id, title, answers from topics where not hidden order by id desc limit 30")
	if err != nil {
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	defer rows.Close()
	topics := []topic{}
	for rows.Next() {
		var t topic
		if rows.Scan(&t.ID, &t.Title, &t.Answers) == nil {
			topics = append(topics, t)
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_ = startPage.Execute(w, map[string]any{"Saying": sayings[rand.Intn(len(sayings))], "Topics": topics})
}

// written turns the Markdown of a member into HTML.
func written(text string) htmltemplate.HTML {
	var page bytes.Buffer
	if err := goldmark.Convert([]byte(text), &page); err != nil {
		return ""
	}
	return htmltemplate.HTML(clean.SanitizeBytes(page.Bytes()))
}

func (s *server) topic(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.Atoi(r.PathValue("id"))
	var title, body string
	if err := s.db.QueryRow("select title, body from topics where id = $1 and not hidden", id).Scan(&title, &body); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_ = topicPage.Execute(w, map[string]any{"Title": title, "Body": written(body), "Views": s.views.add(id)})
}
