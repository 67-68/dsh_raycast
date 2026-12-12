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
import { useState } from "react";
import { sendToDsh, NewChatResponse } from "./api";

function ResultView(props: { prompt: string; result: NewChatResponse }) {
  const { prompt, result } = props;

  const markdown = `
### 💬 我的提问
> ${prompt.replace(/\n/g, "\n> ")}

---

### 🤖 DSH 响应 (${result.reason === "timeout" ? "等待超时 / 执行中" : "已完成"})
${result.reply || "_无文本输出_"}
`;

  return (
    <Detail
      markdown={markdown}
      metadata={
        <Detail.Metadata>
          <Detail.Metadata.Label
            title="会话 ID"
            text={result.sessionId || "未知"}
            icon={Icon.Message}
          />
          <Detail.Metadata.TagList title="状态">
            <Detail.Metadata.TagList.Item
              text={result.reason || "完成"}
              color={result.reason === "idle" ? Color.Green : Color.Orange}
            />
          </Detail.Metadata.TagList>
        </Detail.Metadata>
      }
      actions={
        <ActionPanel>
          {result.dshUrl && (
            <Action.OpenInBrowser
              title="在 DSH Web 打开该会话"
              url={result.dshUrl}
              icon={Icon.Globe}
            />
          )}
          <Action.CopyToClipboard
            title="复制回答内容"
            content={result.reply || ""}
            shortcut={{ modifiers: ["cmd"], key: "c" }}
          />
        </ActionPanel>
      }
    />
  );
}

export default function Command() {
  const { push } = useNavigation();
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(values: { prompt: string }) {
    const text = (values.prompt || "").trim();
    if (!text) {
      showToast({
        style: Toast.Style.Failure,
        title: "请输入提问内容",
      });
      return;
    }

    setIsLoading(true);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "正在向 DSH 创建新会话并提问...",
    });

    try {
      const res = await sendToDsh(text);
      if (!res.ok) {
        throw new Error(res.error || "请求失败");
      }
      toast.style = Toast.Style.Success;
      toast.title = "已收到 DSH 响应";

      push(<ResultView prompt={text} result={res} />);
    } catch (err: any) {
      toast.style = Toast.Style.Failure;
      toast.title = "请求失败";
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
            title="发送至 DSH"
            icon={Icon.Airplane}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.TextArea
        id="prompt"
        title="输入提问"
        placeholder="输入要向 DeepSeek Harness 提出的问题，按下 ⌘+Enter 发送..."
        enableMarkdown
        autoFocus
      />
      <Form.Description text="💡 发送后将在当前运行的 DSH 自动新建 Session 并执行。支持快捷键 ⌘+Enter 提交。" />
    </Form>
  );
}
