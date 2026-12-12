import {
  List,
  ActionPanel,
  Action,
  Icon,
  Color,
  useNavigation,
  showToast,
  Toast,
} from "@raycast/api";
import { useState, useEffect, useMemo } from "react";
import { fetchSessions, SessionItem, SessionFilterMode } from "./api";
import { ChatView, PromptInputForm } from "./ChatView";

export default function SearchChatCommand() {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [searchText, setSearchText] = useState("");
  const [filterMode, setFilterMode] = useState<SessionFilterMode>("week_active");
  const [isLoading, setIsLoading] = useState(true);
  const [indexing, setIndexing] = useState(false);
  const { push } = useNavigation();

  // 从后端获取会话列表（含内容搜索查询）
  const load = async (mode: SessionFilterMode, query?: string) => {
    setIsLoading(true);
    try {
      const result = await fetchSessions({ filterMode: mode, query });
      setSessions(result.items);
      setIndexing(result.indexing);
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

  // 初始化加载与切换 Filter 模式时重新拉取
  useEffect(() => {
    load(filterMode, searchText);
  }, [filterMode]);

  // 当用户在搜索框输入时，做防抖请求内容搜索
  useEffect(() => {
    const handler = setTimeout(() => {
      load(filterMode, searchText);
    }, 350);

    return () => clearTimeout(handler);
  }, [searchText]);

  // 索引仍在构建时，短暂轮询以便命中结果自动浮现
  useEffect(() => {
    if (!indexing || !searchText.trim()) return;
    const timer = setTimeout(() => {
      load(filterMode, searchText);
    }, 1200);
    return () => clearTimeout(timer);
  }, [indexing, searchText, filterMode]);

  // 客户端智能多词匹配过滤：
  // 提取用户输入中的所有关键词，支持跨元数据匹配（包含标题、ID、目录、工作区、以及后端全文检索返回的 snippet）
  const filteredSessions = useMemo(() => {
    const trimmed = searchText.trim();
    if (!trimmed) return sessions;

    const keywords = trimmed.toLowerCase().split(/\s+/).filter(Boolean);

    return sessions.filter((s) => {
      // 后端内容检索已命中的项直接保留
      if (s.matched) return true;

      const targetText = [
        s.title || "",
        s.sessionId || "",
        s.cwd || "",
        s.workspaceTitle || "",
        s.matchedSnippet || "",
      ]
        .join(" ")
        .toLowerCase();

      // 如果有任意一个字段直接包含了完整 query（或者所有独立关键词均在目标文本中命中）
      const matchAllKeywords = keywords.every((kw) => targetText.includes(kw));
      return matchAllKeywords;
    });
  }, [sessions, searchText]);

  // 按工作区分组，分组内按最近活跃时间倒序
  const groupedSessions = useMemo(() => {
    const map = new Map<string, SessionItem[]>();
    for (const item of filteredSessions) {
      const wsName = item.workspaceTitle || "默认工作区";
      if (!map.has(wsName)) {
        map.set(wsName, []);
      }
      map.get(wsName)!.push(item);
    }
    return Array.from(map.entries());
  }, [filteredSessions]);

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder={
        indexing
          ? "正在建立会话内容索引…（首次搜索需要一点时间）"
          : "搜索对话（标题、ID、目录、工作区或对话正文）..."
      }
      onSearchTextChange={setSearchText}
      searchBarAccessory={
        <List.Dropdown
          tooltip="切换筛选范围"
          value={filterMode}
          onChange={(newVal) => setFilterMode(newVal as SessionFilterMode)}
        >
          <List.Dropdown.Item
            title="一周内活跃 + 未归档 (默认)"
            value="week_active"
            icon={Icon.Calendar}
          />
          <List.Dropdown.Item
            title="所有对话 (归档 + 不归档)"
            value="all"
            icon={Icon.Tray}
          />
        </List.Dropdown>
      }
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

            const accessories: List.Item.Accessory[] = [];

            // 1. 提示是否归档
            if (item.isArchived) {
              accessories.push({
                tag: { value: "已归档", color: Color.SecondaryText },
                icon: Icon.Box,
              });
            } else {
              accessories.push({
                tag: { value: "活跃", color: Color.Green },
              });
            }

            // 2. 运行状态
            if (item.running) {
              accessories.push({
                tag: { value: "执行中", color: Color.Orange },
                icon: Icon.Play,
              });
            }

            // 3. 更新时间
            accessories.push({ text: dateStr });

            // 副标题：如果有内容搜索匹配片段则展示内容高亮片段，否则展示工作目录
            const subtitle = item.matchedSnippet
              ? `💬 匹配内容: ${item.matchedSnippet.replace(/\s+/g, " ").slice(0, 50)}...`
              : item.cwd
              ? `📁 ${item.cwd.split("/").pop()}`
              : undefined;

            // 搜索关键字（供 Raycast 本地 Fuzzy Search 命中）
            const keywords = [
              item.title,
              item.sessionId,
              item.cwd || "",
              item.workspaceTitle || "",
              item.matchedSnippet || "",
            ]
              .join(" ")
              .split(/\s+/)
              .filter(Boolean);

            return (
              <List.Item
                key={item.sessionId}
                keywords={keywords}
                icon={
                  item.isArchived
                    ? Icon.Box
                    : item.running
                    ? Icon.Play
                    : Icon.Message
                }
                title={item.title || item.sessionId}
                subtitle={subtitle}
                accessories={accessories}
                actions={
                  <ActionPanel>
                    <Action
                      title="进入对话界面"
                      icon={Icon.Eye}
                      onAction={() =>
                        push(
                          <ChatView
                            sessionId={item.sessionId}
                            initialTitle={item.title}
                          />
                        )
                      }
                    />
                    <Action.OpenInBrowser
                      title="在 DSH Web 中打开（侧栏选择该会话）"
                      url={item.dshUrl}
                      icon={Icon.Globe}
                      shortcut={{ modifiers: ["cmd"], key: "o" }}
                    />
                    <Action.CopyToClipboard
                      title="复制会话 ID"
                      content={item.sessionId}
                      icon={Icon.Clipboard}
                      shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
                    />

                    {/* Action 切换筛选范围 */}
                    <ActionPanel.Section title="筛选预设">
                      <Action
                        title={
                          filterMode === "week_active"
                            ? "✓ 当前: 一周内活跃 + 未归档"
                            : "切换到: 一周内活跃 + 未归档"
                        }
                        icon={Icon.Calendar}
                        shortcut={{ modifiers: ["cmd", "shift"], key: "1" }}
                        onAction={() => setFilterMode("week_active")}
                      />
                      <Action
                        title={
                          filterMode === "all"
                            ? "✓ 当前: 所有对话 (归档 + 不归档)"
                            : "切换到: 所有对话 (归档 + 不归档)"
                        }
                        icon={Icon.Tray}
                        shortcut={{ modifiers: ["cmd", "shift"], key: "2" }}
                        onAction={() => setFilterMode("all")}
                      />
                    </ActionPanel.Section>

                    <ActionPanel.Section>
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
                        onAction={() => load(filterMode, searchText)}
                      />
                    </ActionPanel.Section>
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
