import { List, ActionPanel, Action, Icon, useNavigation, showToast, Toast } from "@raycast/api";
import { useState, useEffect, useMemo } from "react";
import { fetchSessions, SessionItem } from "./api";
import { ChatView, PromptInputForm } from "./ChatView";

export default function SearchChatCommand() {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [searchText, setSearchText] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const { push } = useNavigation();

  const load = async () => {
    setIsLoading(true);
    try {
      const items = await fetchSessions();
      setSessions(items);
    } catch (err: any) {
      showToast({
        style: Toast.Style.Failure,
        title: "无法加载会话列表",
        message: err?.message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  // 1. 关键词过滤（标题、会话ID、目录、工作区名称）
  const filteredSessions = useMemo(() => {
    if (!searchText.trim()) return sessions;
    const q = searchText.toLowerCase();
    return sessions.filter((s) => {
      return (
        s.title.toLowerCase().includes(q) ||
        s.sessionId.toLowerCase().includes(q) ||
        (s.cwd && s.cwd.toLowerCase().includes(q)) ||
        (s.workspaceTitle && s.workspaceTitle.toLowerCase().includes(q))
      );
    });
  }, [sessions, searchText]);

  // 2. 按工作区分组，同时保留每个分组内按活跃时间倒序（且整个列表保持工作区逻辑分区）
  const groupedSessions = useMemo(() => {
    const map = new Map<string, SessionItem[]>();
    for (const item of filteredSessions) {
      const wsName = item.workspaceTitle || "默认工作区";
      if (!map.has(wsName)) {
        map.set(wsName, []);
      }
      map.get(wsName)!.push(item);
    }
    // 每一个分组内的 item 自身已是 updatedAt 倒序
    return Array.from(map.entries());
  }, [filteredSessions]);

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="搜索 DSH 对话 (标题、会话ID、目录、工作区)..."
      onSearchTextChange={setSearchText}
    >
      {groupedSessions.map(([workspaceName, items]) => (
        <List.Section
          key={workspaceName}
          title={`📁 ${workspaceName} (${items.length})`}
        >
          {items.map((item) => {
            const dateStr = item.updatedAt
              ? new Date(item.updatedAt).toLocaleString("zh-CN", {
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "未知时间";

            return (
              <List.Item
                key={item.sessionId}
                icon={item.running ? Icon.Play : Icon.Message}
                title={item.title || item.sessionId}
                subtitle={item.cwd ? `📁 ${item.cwd.split("/").pop()}` : undefined}
                accessories={[
                  { text: item.running ? "执行中" : "就绪" },
                  { text: dateStr },
                ]}
                actions={
                  <ActionPanel>
                    <Action
                      title="进入对话界面"
                      icon={Icon.Eye}
                      onAction={() =>
                        push(<ChatView sessionId={item.sessionId} initialTitle={item.title} />)
                      }
                    />
                    <Action.OpenInBrowser
                      title="在 DSH Web 中打开"
                      url={item.dshUrl}
                      icon={Icon.Globe}
                      shortcut={{ modifiers: ["cmd"], key: "o" }}
                    />
                    <Action
                      title="创建新对话"
                      icon={Icon.Plus}
                      shortcut={{ modifiers: ["cmd"], key: "n" }}
                      onAction={() => push(<PromptInputForm />)}
                    />
                    <Action
                      title="刷新列表"
                      icon={Icon.RotateClockwise}
                      shortcut={{ modifiers: ["cmd"], key: "r" }}
                      onAction={load}
                    />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      ))}
    </List>
  );
}
