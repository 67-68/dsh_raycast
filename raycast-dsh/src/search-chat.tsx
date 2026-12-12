import { List, ActionPanel, Action, Icon, useNavigation, showToast, Toast } from "@raycast/api";
import { useState, useEffect } from "react";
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

  const filteredSessions = sessions.filter((s) => {
    if (!searchText.trim()) return true;
    const q = searchText.toLowerCase();
    return (
      s.title.toLowerCase().includes(q) ||
      s.sessionId.toLowerCase().includes(q) ||
      (s.cwd && s.cwd.toLowerCase().includes(q))
    );
  });

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="搜索 DSH 历史会话 (标题、会话ID、目录)..."
      onSearchTextChange={setSearchText}
    >
      <List.Section title={`近期对话 (${filteredSessions.length})`}>
        {filteredSessions.map((item) => {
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
    </List>
  );
}
