# Runbook

## Messages stuck as pending

1. Check outbox lag:

   ```sql
   SELECT count(*), min(created_at) FROM outbox WHERE relayed_at IS NULL;
   ```

2. If lag grows, restart the relay: `kubectl rollout restart deploy/chat-relay`.
3. Confirm the [notifier](#node:notifier) consumer group is catching up.

---

Escalate to the on-call owner of the chat service if lag exceeds **5 minutes**.
