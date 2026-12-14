package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	cookieName   = "__Host-peanuts"
	cookieMaxAge = 34560000
	codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	codeValidMs  = 10 * 60 * 1000
	maxAttempts  = 10
	maxCodes     = 5
	maxDevice    = 200
)

type token struct {
	token, person, client string
}

func (s *server) authenticate(r *http.Request) (token, error) {
	t := token{}
	if bearer, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok {
		t.token = bearer
	} else if c, err := r.Cookie(cookieName); err == nil {
		t.token = c.Value
	} else {
		return t, errUnauthorized
	}
	err := s.db.QueryRowContext(r.Context(), "SELECT person, client FROM tokens WHERE hash = ?", hash(t.token)).
		Scan(&t.person, &t.client)
	if errors.Is(err, sql.ErrNoRows) {
		return t, errUnauthorized
	}
	return t, err
}

func setCookie(w http.ResponseWriter, value string) {
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: value, Path: "/", MaxAge: cookieMaxAge,
		Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode,
	})
}

func newCode() string {
	b := make([]byte, 8)
	rand.Read(b)
	for i := range b {
		b[i] = codeAlphabet[b[i]%32]
	}
	return string(b[:4]) + "-" + string(b[4:])
}

func normalizeCode(code string) string {
	return strings.ToUpper(strings.ReplaceAll(code, "-", ""))
}

// addCode returns a pairing code and when it expires.
func addCode(ctx context.Context, db *sql.DB, person string, now int64) (string, int64, error) {
	code, expires := newCode(), now+codeValidMs
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRow("SELECT count(*) FROM codes WHERE person = ? AND expires > ?", person, now).Scan(&n); err != nil {
			return err
		}
		if n >= maxCodes {
			return errSlowDown
		}
		_, err := tx.Exec("INSERT INTO codes VALUES (?, ?, ?)", hash(normalizeCode(code)), person, expires)
		return err
	})
	return code, expires, err
}

func (s *server) handleCodes(w http.ResponseWriter, r *http.Request) {
	t, err := s.authenticate(r)
	if err != nil {
		s.fail(w, err)
		return
	}
	var req struct{}
	if err := readJSON(w, r, &req); err != nil {
		s.fail(w, err)
		return
	}
	code, expires, err := addCode(r.Context(), s.db, t.person, s.now())
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"code": code, "expires": expires})
}

// attempts allows maxAttempts per minute.
type attempts struct {
	mu    sync.Mutex
	times []int64
}

func (a *attempts) allow(now int64) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	recent := a.times[:0]
	for _, t := range a.times {
		if now-t < time.Minute.Milliseconds() {
			recent = append(recent, t)
		}
	}
	a.times = recent
	if len(a.times) >= maxAttempts {
		return false
	}
	a.times = append(a.times, now)
	return true
}

type pairRequest struct{ Code, Device, Client string }

type person struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type pairResponse struct {
	Database string `json:"database"`
	Person   person `json:"person"`
	Token    string `json:"token,omitempty"`
}

func (s *server) handlePair(w http.ResponseWriter, r *http.Request) {
	var req pairRequest
	if err := readJSON(w, r, &req); err != nil {
		s.fail(w, err)
		return
	}
	if req.Code == "" || req.Device == "" || len(req.Device) > maxDevice || (req.Client != "web" && req.Client != "native") {
		s.fail(w, errBadRequest)
		return
	}
	if !s.pairs.allow(s.now()) {
		s.fail(w, errSlowDown)
		return
	}
	res, secret, err := s.pair(r.Context(), req)
	if err != nil {
		s.fail(w, err)
		return
	}
	if req.Client == "web" {
		setCookie(w, secret)
	} else {
		res.Token = secret
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *server) pair(ctx context.Context, req pairRequest) (*pairResponse, string, error) {
	b := make([]byte, 32)
	rand.Read(b)
	secret := base64.RawURLEncoding.EncodeToString(b)
	res := &pairResponse{}
	err := inTx(ctx, s.db, func(tx *sql.Tx) error {
		if _, err := tx.Exec("DELETE FROM codes WHERE expires <= ?", s.now()); err != nil {
			return err
		}
		err := tx.QueryRow(`DELETE FROM codes WHERE hash = ? RETURNING person`, hash(normalizeCode(req.Code))).
			Scan(&res.Person.ID)
		if errors.Is(err, sql.ErrNoRows) {
			return errBadCode
		}
		if err != nil {
			return err
		}
		if err := tx.QueryRow("SELECT name FROM persons WHERE id = ?", res.Person.ID).Scan(&res.Person.Name); err != nil {
			return err
		}
		if err := tx.QueryRow("SELECT database FROM meta").Scan(&res.Database); err != nil {
			return err
		}
		_, err = tx.Exec("INSERT INTO tokens (hash, person, device, client, created) VALUES (?, ?, ?, ?, ?)",
			hash(secret), res.Person.ID, req.Device, req.Client, s.now())
		return err
	})
	return res, secret, err
}
