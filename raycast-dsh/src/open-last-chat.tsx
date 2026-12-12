import { Detail, showToast, Toast } from "@raycast/api";
import { useState, useEffect } from "react";
import { fetchSessions } from "./api";
import { ChatView } from "./ChatView";

export default function OpenLastChatCommand() {
  const [lastSessionId, setLastSessionId] = useState<string | null>(null);
  const [lastTitle, setLastTitle] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetchSessions()
      .then((result) => {
        const items = result.items;
        if (!items || items.length === 0) {
          setError("没有找到任何历史对话记录。");
          return;
        }
        // 列表本身已经按 updatedAt 倒序排序，取第 0 个即为最近一条
        const latest = items[0];
        setLastSessionId(latest.sessionId);
        setLastTitle(latest.title);
      })
      .catch((err) => {
        const msg = err?.message || String(err);
        setError(msg);
        showToast({
          style: Toast.Style.Failure,
          title: "获取最近对话失败",
          message: msg,
        });
      })
      .finally(() => {
        setIsLoading(false);
      });
  }, []);

  if (lastSessionId) {
    return <ChatView sessionId={lastSessionId} initialTitle={lastTitle} />;
  }

  return (
    <Detail
      isLoading={isLoading}
      markdown={
        error
          ? `### ⚠️ 打开最近会话失败\n\n${error}`
          : "### 🔍 正在检索最近活跃的 DSH 对话..."
      }
    />
  );
}
