# API Gateway

The gateway is the only public entry point. It owns TLS, session checks and
routing to the [Chat Service](#node:chat).

## Routes

| Method | Path | Upstream | Auth |
|:-------|:-----|:---------|:----:|
| `GET` | `/v1/conversations` | chat `ListConversations` | session |
| `GET` | `/v1/conversations/{id}/messages?before=<cursor>` | chat `ListMessages` | session |
| `POST` | `/v1/conversations/{id}/messages` | chat `SendMessage` | session + CSRF |
| `GET` | `/ws` | chat `Subscribe` (stream) | session |

## Limits

1. 20 requests per second per session, burst 40.
2. WebSocket frames above 64 KiB are rejected with close code `1009`.

> Rate limits are enforced before authentication so anonymous floods never reach the session store.
