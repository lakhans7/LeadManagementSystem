package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

type app struct{ db *sql.DB }
type lead struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Email      string  `json:"email"`
	Source     string  `json:"source"`
	Status     string  `json:"status"`
	Owner      string  `json:"owner"`
	ReceivedAt string  `json:"received_at"`
	Score      float64 `json:"score"`
}
type createLeadRequest struct {
	Name   string `json:"name"`
	Email  string `json:"email"`
	Phone  string `json:"phone"`
	Source string `json:"source"`
	Owner  string `json:"owner"`
}
type response struct {
	Status  string `json:"status"`
	Service string `json:"service"`
	Time    string `json:"time"`
}

func main() {
	port := getenv("API_PORT", "8080")
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		log.Fatal("DATABASE_URL is required")
	}
	db, err := sql.Open("pgx", databaseURL)
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	if err := db.PingContext(ctx); err != nil {
		cancel()
		log.Fatalf("connect database: %v", err)
	}
	cancel()
	server := &http.Server{Addr: ":" + port, Handler: cors(loggingMiddleware(routes(app{db: db}))), ReadHeaderTimeout: 5 * time.Second}
	shutdown := make(chan os.Signal, 1)
	signal.Notify(shutdown, syscall.SIGINT, syscall.SIGTERM)
	go func() {
		log.Printf("lead API listening on %s", server.Addr)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server failed: %v", err)
		}
	}()
	<-shutdown
	ctx, cancel = context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		log.Printf("graceful shutdown failed: %v", err)
	}
}

func routes(a app) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, response{"ok", "lead-api", time.Now().UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, _ *http.Request) {
		if err := a.db.Ping(); err != nil {
			writeError(w, http.StatusServiceUnavailable, "database unavailable")
			return
		}
		writeJSON(w, http.StatusOK, response{"ready", "lead-api", time.Now().UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc("GET /v1/leads", a.listLeads)
	mux.HandleFunc("POST /v1/leads", a.createLead)
	mux.HandleFunc("PATCH /v1/leads/{id}/status", a.updateStatus)
	return mux
}

func (a app) listLeads(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit := 50
	if value, err := strconv.Atoi(q.Get("limit")); err == nil && value > 0 && value <= 100 {
		limit = value
	}
	where, args := []string{"l.tenant_id = (SELECT id FROM tenants ORDER BY created_at LIMIT 1)"}, []any{}
	add := func(condition, value string) {
		if strings.TrimSpace(value) != "" {
			args = append(args, value)
			where = append(where, condition+" $"+strconv.Itoa(len(args)))
		}
	}
	add("l.status =", q.Get("status"))
	add("l.source =", q.Get("source"))
	if value := strings.TrimSpace(q.Get("search")); value != "" {
		args = append(args, "%"+strings.ToLower(value)+"%")
		placeholder := "$" + strconv.Itoa(len(args))
		where = append(where, "(lower(c.name) LIKE "+placeholder+" OR lower(c.normalized_email) LIKE "+placeholder+")")
	}
	args = append(args, limit)
	statement := `SELECT l.id::text, c.name, c.normalized_email, l.source, l.status, COALESCE(u.identity_subject, 'Unassigned'), l.updated_at, COALESCE(l.score, 0)::float8 FROM leads l JOIN contacts c ON c.id = l.contact_id LEFT JOIN users u ON u.id = l.owner_user_id WHERE ` + strings.Join(where, " AND ") + ` ORDER BY l.updated_at DESC LIMIT $` + strconv.Itoa(len(args))
	rows, err := a.db.Query(statement, args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list leads")
		return
	}
	defer rows.Close()
	items := make([]lead, 0)
	for rows.Next() {
		var item lead
		var received time.Time
		if err := rows.Scan(&item.ID, &item.Name, &item.Email, &item.Source, &item.Status, &item.Owner, &received, &item.Score); err != nil {
			writeError(w, http.StatusInternalServerError, "could not read leads")
			return
		}
		item.ReceivedAt = received.UTC().Format(time.RFC3339)
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "could not finish reading leads")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": items, "total": len(items), "next": nil})
}

func (a app) createLead(w http.ResponseWriter, r *http.Request) {
	var input createLeadRequest
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil || strings.TrimSpace(input.Name) == "" || strings.TrimSpace(input.Email) == "" {
		writeError(w, http.StatusBadRequest, "name and email are required")
		return
	}
	input.Email, input.Name, input.Source = strings.ToLower(strings.TrimSpace(input.Email)), strings.TrimSpace(input.Name), strings.TrimSpace(input.Source)
	if input.Source == "" {
		input.Source = "webform"
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	tenantID, err := firstTenant(ctx, a.db)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "tenant is not configured")
		return
	}
	contactID, err := ensureContact(ctx, a.db, tenantID, input)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not save contact")
		return
	}
	transaction, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not start lead transaction")
		return
	}
	defer transaction.Rollback()
	providerEventID := randomID()
	var id string
	err = transaction.QueryRowContext(ctx, `INSERT INTO leads (tenant_id, contact_id, source) VALUES ($1, $2, $3) RETURNING id`, tenantID, contactID, input.Source).Scan(&id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not save lead")
		return
	}
	if _, err = transaction.ExecContext(ctx, `INSERT INTO lead_source_events (tenant_id, lead_id, provider, provider_event_id, idempotency_key) VALUES ($1, $2, 'dashboard', $3, $3)`, tenantID, id, providerEventID); err != nil {
		writeError(w, http.StatusInternalServerError, "could not save source event")
		return
	}
	if _, err = transaction.ExecContext(ctx, `INSERT INTO lead_status_history (lead_id, to_status, reason, actor_type) VALUES ($1, 'new', 'lead created from dashboard', 'user')`, id); err != nil {
		writeError(w, http.StatusInternalServerError, "could not save lead history")
		return
	}
	if err = transaction.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "could not commit lead")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"id": id, "status": "new"})
}

func (a app) updateStatus(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil || !validStatus(input.Status) {
		writeError(w, http.StatusBadRequest, "invalid status")
		return
	}
	transaction, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not start status transaction")
		return
	}
	defer transaction.Rollback()
	result, err := transaction.ExecContext(r.Context(), `UPDATE leads SET status = $1, version = version + 1, updated_at = now() WHERE id = $2`, input.Status, r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not update lead")
		return
	}
	if count, _ := result.RowsAffected(); count == 0 {
		writeError(w, http.StatusNotFound, "lead not found")
		return
	}
	if _, err = transaction.ExecContext(r.Context(), `INSERT INTO lead_status_history (lead_id, to_status, reason, actor_type) VALUES ($1, $2, 'status changed from dashboard', 'user')`, r.PathValue("id"), input.Status); err != nil {
		writeError(w, http.StatusInternalServerError, "could not save lead history")
		return
	}
	if err = transaction.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "could not commit status")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": input.Status})
}

func firstTenant(ctx context.Context, db *sql.DB) (string, error) {
	var id string
	err := db.QueryRowContext(ctx, `SELECT id FROM tenants ORDER BY created_at LIMIT 1`).Scan(&id)
	return id, err
}
func ensureContact(ctx context.Context, db *sql.DB, tenantID string, input createLeadRequest) (string, error) {
	var id string
	err := db.QueryRowContext(ctx, `SELECT id FROM contacts WHERE tenant_id = $1 AND normalized_email = $2`, tenantID, input.Email).Scan(&id)
	if err == nil {
		_, err = db.ExecContext(ctx, `UPDATE contacts SET name = $1, normalized_phone = NULLIF($2, '') WHERE id = $3`, input.Name, strings.TrimSpace(input.Phone), id)
		return id, err
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	err = db.QueryRowContext(ctx, `INSERT INTO contacts (tenant_id, normalized_email, normalized_phone, name) VALUES ($1, $2, NULLIF($3, ''), $4) RETURNING id`, tenantID, input.Email, strings.TrimSpace(input.Phone), input.Name).Scan(&id)
	return id, err
}
func validStatus(value string) bool {
	switch value {
	case "new", "working", "qualified", "converted", "lost", "junk":
		return true
	}
	return false
}
func randomID() string {
	bytes := make([]byte, 12)
	_, _ = rand.Read(bytes)
	return hex.EncodeToString(bytes)
}
func getenv(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}
func loggingMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("method=%s path=%s duration=%s", r.Method, r.URL.Path, time.Since(started))
	})
}
func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
