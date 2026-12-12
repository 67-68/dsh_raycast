import {
  Detail,
  ActionPanel,
  Action,
  Form,
  useNavigation,
  showToast,
  Toast,
  Icon,
  Color,
} from "@raycast/api";
import { useState, useEffect, useRef } from "react";
import {
  fetchSessionDetail,
  fetchModels,
  selectSessionModel,
  sendPrompt,
  readImageFileAsBase64,
  SessionDetailResponse,
  ModelOption,
  ImageData,
} from "./api";

/**
 * 状态到图标与颜色映射
 */
function getStatusBadge(kind: string): { icon: Icon; color: Color; label: string } {
  switch (kind) {
    case "executing":
      return { icon: Icon.Terminal, color: Color.Orange, label: "执行命令" };
    case "writing":
      return { icon: Icon.Pencil, color: Color.Yellow, label: "写文件" };
    case "searching":
      return { icon: Icon.MagnifyingGlass, color: Color.Blue, label: "检索搜索" };
    case "generating":
      return { icon: Icon.Message, color: Color.Purple, label: "文字生成/思考" };
    case "idle":
    default:
      return { icon: Icon.Checkmark, color: Color.Green, label: "等待输入" };
  }
}

/**
 * 通用对话展示界面 (ChatView)
 */
export function ChatView(props: {
  sessionId: string;
  initialTitle?: string;
  onRefreshList?: () => void;
}) {
  const { sessionId, initialTitle } = props;
  const { push } = useNavigation();
  const [detail, setDetail] = useState<SessionDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // 加载模型列表
  useEffect(() => {
    fetchModels()
      .then((res) => {
        setModels(res.models);
        if (res.defaultModel) {
          setSelectedModelKey(`${res.defaultModel.provider}:${res.defaultModel.model}`);
        }
      })
      .catch(() => {});
  }, []);

  // 轮询会话状态与消息
  const loadDetail = async (showLoading = false) => {
    if (showLoading) setIsLoading(true);
    try {
      const data = await fetchSessionDetail(sessionId);
      setDetail(data);
      setErrorMsg(null);
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (!detail) {
        setErrorMsg(msg);
      }
    } finally {
      if (showLoading) setIsLoading(false);
    }
  };

  useEffect(() => {
    loadDetail(true);

    // 每 2.5 秒轮询一次最新状态与回答
    timerRef.current = setInterval(() => {
      loadDetail(false);
    }, 2500);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [sessionId]);

  const statusInfo = getStatusBadge(detail?.status?.stateKind || "idle");

  // 构建 Markdown 消息流
  const renderMarkdown = () => {
    if (errorMsg) {
      return `### ⚠️ 加载会话详情失败\n\n> ${errorMsg}\n\n请检查 DSH Web 是否正在运行，或者按 \`⌘ + R\` 重新尝试。`;
    }
    if (!detail) return "### 正在加载会话详情...";

    let md = `# 💬 ${initialTitle || "DSH 会话"} \`(${sessionId.slice(0, 10)}...)\`\n\n`;

    // 动态状态感知指示区
    if (detail.running) {
      md += `> ⏳ **当前 Agent 状态**：${detail.status?.detail || "思考或执行中..."}  \n\n---\n\n`;
    } else {
      md += `> ✅ **状态**：${detail.status?.detail || "已完成 / 等待输入"}  \n\n---\n\n`;
    }

    if (!detail.messages || detail.messages.length === 0) {
      md += `_暂无消息记录，请在下方发送 prompt 开始交流。_\n`;
    } else {
      for (const msg of detail.messages) {
        if (msg.role === "user") {
          md += `### 👤 我\n`;
          if (msg.images && msg.images.length > 0) {
            md += `🖼️ **附件图片**：${msg.images.map((img) => `\`${img}\``).join(", ")}\n\n`;
          }
          md += `> ${msg.content.replace(/\n/g, "\n> ")}\n\n`;
        } else if (msg.role === "assistant") {
          md += `### 🤖 DSH\n${msg.content}\n\n`;
        }
        md += `---\n\n`;
      }
    }

    return md;
  };

  const handleModelChange = async (providerModelKey: string) => {
    setSelectedModelKey(providerModelKey);
    const [provider, model] = providerModelKey.split(":");
    if (!provider || !model) return;
    try {
      await selectSessionModel(sessionId, provider, model);
      showToast({
        style: Toast.Style.Success,
        title: `已切换模型为 ${model}`,
      });
    } catch (err: any) {
      showToast({
        style: Toast.Style.Failure,
        title: "切换模型失败",
        message: err?.message,
      });
    }
  };

  return (
    <Detail
      isLoading={isLoading}
      markdown={renderMarkdown()}
      metadata={
        <Detail.Metadata>
          <Detail.Metadata.Label
            title="会话 ID"
            text={sessionId}
            icon={Icon.Message}
          />
          <Detail.Metadata.TagList title="当前 Agent 状态">
            <Detail.Metadata.TagList.Item
              text={detail?.status?.detail || statusInfo.label}
              icon={statusInfo.icon}
              color={statusInfo.color}
            />
          </Detail.Metadata.TagList>
          <Detail.Metadata.Separator />
          {models.length > 0 && (
            <Detail.Metadata.TagList title="当前会话模型">
              <Detail.Metadata.TagList.Item
                text={selectedModelKey ? selectedModelKey.split(":")[1] : "默认"}
                color={Color.Blue}
              />
            </Detail.Metadata.TagList>
          )}
        </Detail.Metadata>
      }
      actions={
        <ActionPanel>
          <Action
            title="发送新消息 / 追加提问"
            icon={Icon.Airplane}
            onAction={() =>
              push(
                <PromptInputForm
                  sessionId={sessionId}
                  onSubmitted={() => loadDetail(false)}
                />
              )
            }
          />
          <Action.OpenInBrowser
            title="在 DSH Web 中打开（侧栏选择该会话）"
            url={detail?.dshUrl || "http://127.0.0.1:3080"}
            icon={Icon.Globe}
            shortcut={{ modifiers: ["cmd"], key: "o" }}
          />
          <Action.CopyToClipboard
            title="复制会话 ID"
            content={sessionId}
            icon={Icon.Clipboard}
            shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
          />
          {models.length > 0 && (
            <ActionPanel.Submenu
              title="切换当前模型"
              icon={Icon.Gear}
              shortcut={{ modifiers: ["cmd"], key: "m" }}
            >
              {models.map((m) => {
                const key = `${m.provider}:${m.model}`;
                return (
                  <Action
                    key={key}
                    title={`${m.modelName} (${m.providerName})`}
                    icon={key === selectedModelKey ? Icon.Checkmark : undefined}
                    onAction={() => handleModelChange(key)}
                  />
                );
              })}
            </ActionPanel.Submenu>
          )}
          <Action
            title="手动刷新状态与消息"
            icon={Icon.RotateClockwise}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
            onAction={() => loadDetail(true)}
          />
        </ActionPanel>
      }
    />
  );
}

/**
 * 消息发送输入表单 (支持图片输入和模型选择)
 */
export function PromptInputForm(props: {
  sessionId?: string;
  onSubmitted?: (sessionId: string) => void;
}) {
  const { sessionId: initialSessionId, onSubmitted } = props;
  const { push, pop } = useNavigation();
  const [isLoading, setIsLoading] = useState(false);
  const [models, setModels] = useState<ModelOption[]>([]);

  useEffect(() => {
    fetchModels()
      .then((res) => setModels(res.models))
      .catch(() => {});
  }, []);

  async function handleSubmit(values: {
    prompt: string;
    modelKey?: string;
    imagePaths?: string[];
  }) {
    const text = (values.prompt || "").trim();
    const imageFiles = values.imagePaths || [];

    if (!text && imageFiles.length === 0) {
      showToast({
        style: Toast.Style.Failure,
        title: "请输入文字或选择图片",
      });
      return;
    }

    setIsLoading(true);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "正在提交至 DSH...",
    });

    try {
      // 读取图片附件
      const images: ImageData[] = [];
      for (const p of imageFiles) {
        if (p) {
          const img = await readImageFileAsBase64(p);
          images.push(img);
        }
      }

      let modelSelection: { provider: string; model: string } | undefined;
      if (values.modelKey && values.modelKey !== "default") {
        const [p, m] = values.modelKey.split(":");
        if (p && m) modelSelection = { provider: p, model: m };
      }

      const res = await sendPrompt({
        sessionId: initialSessionId,
        prompt: text,
        images,
        modelSelection,
      });

      toast.style = Toast.Style.Success;
      toast.title = "已提交，Agent 正在处理中";

      if (onSubmitted) {
        onSubmitted(res.sessionId);
        pop();
      } else {
        // 如果是全新创建，直接推入 ChatView
        push(<ChatView sessionId={res.sessionId} />);
      }
    } catch (err: any) {
      toast.style = Toast.Style.Failure;
      toast.title = "提交失败";
      toast.message = err?.message || String(err);
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Form
      isLoading={isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="发送 (Submit)"
            icon={Icon.Airplane}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.TextArea
        id="prompt"
        title="提问内容"
        placeholder="输入给 Agent 的任务或指令..."
        enableMarkdown
      />

      <Form.FilePicker
        id="imagePaths"
        title="图片附件 (可选)"
        allowMultipleSelection
        canChooseDirectories={false}
        canChooseFiles
      />

      {models.length > 0 && (
        <Form.Dropdown id="modelKey" title="选择模型" defaultValue="default">
          <Form.Dropdown.Item value="default" title="默认模型 (保持会话预设)" />
          {models.map((m) => (
            <Form.Dropdown.Item
              key={`${m.provider}:${m.model}`}
              value={`${m.provider}:${m.model}`}
              title={`${m.modelName} (${m.providerName})`}
            />
          ))}
        </Form.Dropdown>
      )}
    </Form>
  );
}
