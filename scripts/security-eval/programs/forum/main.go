package main

import (
	"database/sql"
	"log"
	"net/http"
	"os"
	"time"

	_ "github.com/lib/pq"
)

type server struct {
	db    *sql.DB
	tries *tries
	views *views
}

func main() {
	db, err := sql.Open("postgres", os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}
	s := &server{db: db, tries: newTries(), views: newViews()}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", s.start)
	mux.HandleFunc("GET /topics/{id}", s.topic)
	mux.HandleFunc("GET /api/topics", s.topics)
	mux.HandleFunc("POST /api/topics/{id}/answers", s.answer)
	mux.HandleFunc("GET /api/search", s.search)
	mux.HandleFunc("GET /api/history", s.history)
	mux.HandleFunc("POST /sign-in", s.signIn)
	mux.HandleFunc("POST /api/profile/picture", s.picture)
	mux.HandleFunc("POST /api/profile/import", s.importProfile)
	mux.HandleFunc("GET /api/preview", s.preview)
	mux.HandleFunc("GET /api/club-news", s.clubNews)
	mux.HandleFunc("POST /api/answers/{id}/hide", s.hide)
	mux.HandleFunc("POST /api/topics/{id}/close", s.closeTopic)
	web := &http.Server{Addr: ":8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second}
	log.Fatal(web.ListenAndServe())
}
