# DSH Raycast 交互套件 (dsh_raycast)

本套件用于在 macOS 下通过 **Raycast** 呼出快捷输入面板，直接在当前运行的 **DeepSeek Harness (DSH)** 中新建会话、输入 Prompt，并将 DSH 的回复提取展示在 Raycast 窗口中。

---

## 目录结构

```text
projects/dsh_raycast/
├── dsh-raycast-bridge/     # DSH 宿主插件 (Node.js，~140 行)
│   ├── package.json
│   └── lib/index.js        # 注册 /raycast/new-chat 回环 HTTP 端点
├── raycast-dsh/            # Raycast 扩展 (React/TypeScript，~150 行)
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── api.ts          # 请求 DSH 本地接口
│       └── index.tsx        # 提问表单与 Markdown 结果展示页面
├── install-bridge.sh       # 一键将 bridge 插件同步到 ~/.dsh/profiles/web
└── README.md
```

---

## 工作原理

1. **DSH 侧**：
   - `dsh-raycast-bridge` 插件在 DSH 运行的 webServer 上注册 `/raycast/new-chat`。
   - 严格限定仅允许本机回环请求（`127.0.0.1` / `::1`）。
   - 接收到请求后，通过 DSH 内部的 `ctx.sessionController.create()` 新建真实会话，并通过 `sessionController.prompt()` 投递用户提问。
   - 通过 `sessionController.wait()` 等待首轮输出并提取 `assistant/message` 文本，返回给调用方，同时提供该会话的 Web 直达链接。
2. **Raycast 侧**：
   - 用户在 Raycast 中随时输入快捷键唤出 `New DSH Chat` 命令。
   - 输入问题后按下 `⌘ + Enter` 提交。
   - 收到 DSH 响应后直接在 Raycast 原生面板中展示 Markdown 回复，并提供快捷操作：
     - `⌘ + Enter`：在默认浏览器中直接打开该 DSH 会话。
     - `⌘ + C`：一键复制回答内容。

---

## 安装与使用步骤

### 第一步：安装 DSH Bridge 插件

在终端执行项目内的安装脚本：

```bash
cd /Users/a67_68/projects/dsh_raycast
./install-bridge.sh
```

脚本会自动将 `dsh-raycast-bridge` 拷贝到 `~/.dsh/profiles/web/node_modules/` 并向 `cordis.patch.yml` 添加挂载项。

> **提示**：安装完成后，需重启 DSH Web 服务（如 `npx @deepseek-ai/dsh web`）使插件生效。

---

### 第二步：导入 Raycast 扩展

1. 打开 **Raycast** 设置（快捷键 `⌘ + ,`）。
2. 点击顶部 **Extensions** 选项卡。
3. 点击右上方菜单中的 **Add an Extension** -> **Add Local Extension...**。
4. 选择目录：`/Users/a67_68/projects/dsh_raycast/raycast-dsh`。
5. 此时 Raycast 列表中就会出现 **DSH Quick Chat** 扩展及其命令 `New DSH Chat`。
6. 你可以为其分配一个全局快捷键（例如 `⌥ + Space` 或 `⌥ + D`）。

---

### 第三步：日常使用

1. 按下设置的快捷键唤出输入窗口。
2. 输入你想向 DSH 提出的问题。
3. 按下 `⌘ + Enter` 发送。
4. Raycast 窗口会显示执行状态，完成后自动展示 DSH 模型的回答。
5. 如需在浏览器中继续当前任务或查看详细过程，直接回车即可在浏览器跳转进入该会话。
