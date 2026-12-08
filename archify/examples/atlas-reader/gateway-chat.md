# Gateway → Chat (gRPC)

| Call | Kind | Deadline |
|------|------|---------:|
| `ListMessages` | unary | 2 s |
| `SendMessage` | unary | 3 s |
| `Subscribe` | server stream | none (heartbeat 25 s) |

The gateway forwards the authenticated `user_id` as metadata; the chat service never trusts
user identity from the request body.
