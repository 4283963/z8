package main

import (
	"encoding/json"
	"log"
	"net/http"
	"sync"

	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool {
		return true
	},
}

type ClientType string

const (
	ClientTypeMotor    ClientType = "motor"
	ClientTypeFrontend ClientType = "frontend"
)

const sendBufferSize = 64

type Client struct {
	conn *websocket.Conn
	typ  ClientType
	send chan []byte
}

type Message struct {
	Type   string   `json:"type"`
	Target *string  `json:"target,omitempty"`
	Action *string  `json:"action,omitempty"`
	Steps  *float64 `json:"steps,omitempty"`
	Rate   *float64 `json:"rate,omitempty"`
}

var (
	motorClient   *Client
	frontendConns = make(map[*Client]bool)
	connLock      sync.RWMutex
)

func newClient(conn *websocket.Conn, typ ClientType) *Client {
	return &Client{
		conn: conn,
		typ:  typ,
		send: make(chan []byte, sendBufferSize),
	}
}

func (c *Client) writePump() {
	defer func() {
		c.conn.Close()
	}()
	for msg := range c.send {
		if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
			log.Printf("write error for %s: %v", c.typ, err)
			return
		}
	}
}

func (c *Client) enqueue(msg []byte) {
	select {
	case c.send <- msg:
	default:
		<-c.send
		c.send <- msg
	}
}

func broadcastToFrontends(raw []byte) {
	connLock.RLock()
	conns := make([]*Client, 0, len(frontendConns))
	for c := range frontendConns {
		conns = append(conns, c)
	}
	connLock.RUnlock()

	for _, c := range conns {
		c.enqueue(raw)
	}
}

func forwardToMotor(raw []byte) {
	connLock.RLock()
	m := motorClient
	connLock.RUnlock()
	if m != nil {
		m.enqueue(raw)
	}
}

func handleMotor(conn *websocket.Conn) {
	client := newClient(conn, ClientTypeMotor)

	connLock.Lock()
	motorClient = client
	connLock.Unlock()

	log.Println("[bridge] motor connected")

	go client.writePump()

	defer func() {
		connLock.Lock()
		if motorClient == client {
			motorClient = nil
		}
		connLock.Unlock()
		close(client.send)
		log.Println("[bridge] motor disconnected")
	}()

	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return
		}

		var msg Message
		if err := json.Unmarshal(raw, &msg); err != nil {
			log.Printf("motor json parse error: %v", err)
			continue
		}

		if msg.Type == "motor_status" {
			broadcastToFrontends(raw)
		}
	}
}

func handleFrontend(conn *websocket.Conn) {
	client := newClient(conn, ClientTypeFrontend)

	connLock.Lock()
	frontendConns[client] = true
	connLock.Unlock()

	log.Println("[bridge] frontend connected")

	go client.writePump()

	defer func() {
		connLock.Lock()
		delete(frontendConns, client)
		connLock.Unlock()
		close(client.send)
		log.Println("[bridge] frontend disconnected")
	}()

	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return
		}

		var msg Message
		if err := json.Unmarshal(raw, &msg); err != nil {
			log.Printf("frontend json parse error: %v", err)
			continue
		}

		if msg.Target != nil && *msg.Target == "motor" {
			forwardToMotor(raw)
		}
	}
}

func handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("upgrade error: %v", err)
		return
	}

	clientType := r.Header.Get("X-Client-Type")
	if clientType == "" {
		clientType = "frontend"
	}

	switch ClientType(clientType) {
	case ClientTypeMotor:
		handleMotor(conn)
	default:
		handleFrontend(conn)
	}
}

func main() {
	http.HandleFunc("/ws", handleWS)

	log.Println("[bridge] starting on :8765")
	if err := http.ListenAndServe(":8765", nil); err != nil {
		log.Fatal(err)
	}
}
