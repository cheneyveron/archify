# gateway 容器

```yaml
replicas: 2
ports: [8080]
env:
  CHAT_ADDR: chat:9090
```

承载 [API 网关](#entity:gateway)。健康检查 `GET /healthz`。
