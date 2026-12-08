# Chat 服务接口

```proto
service ChatService {
  rpc SendMessage(SendMessageRequest) returns (Message);
  rpc History(HistoryRequest) returns (stream Message);
}
```

1. `SendMessage` 在同一事务里写消息和 outbox，见[发送用例](#node:impl-chat/send)。
2. `History` 按会话 id 倒序分页。

上游调用方：[API 网关](#node:gateway)。运行在 [chat 容器](#node:deploy-cluster/chat-pod)。
