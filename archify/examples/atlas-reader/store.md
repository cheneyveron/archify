# PostgreSQL schema

| Table | Purpose | Key columns |
|-------|---------|-------------|
| `conversations` | one row per conversation | `id`, `created_at` |
| `messages` | message bodies | `id`, `conversation_id`, `client_id`, `body` |
| `outbox` | events waiting for the relay | `id`, `payload`, `relayed_at` |

Unique index `messages (conversation_id, client_id)` makes `SendMessage` idempotent.
