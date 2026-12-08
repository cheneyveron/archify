# Web client

The single-page app keeps one WebSocket per signed-in tab to the [API Gateway](#node:gateway).
Read the [socket contract](#relation:web-gateway) before changing reconnect behaviour.

- Optimistic rendering: a sent message shows immediately with a *pending* marker.
- The marker clears when the server echo arrives with the same `client_id`.
