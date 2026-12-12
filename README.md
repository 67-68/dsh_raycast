# DSH Raycast Suite

DeepSeek Harness (DSH) 的 Raycast 原生集成套件，支持在 Raycast 中快速新建对话、检索历史对话、直达最近对话，具备 Agent 实时状态感知、模型切换与图片附件支持。

---

## 🌟 功能特性

1. **三合一 Raycast 命令**：
   - `New DSH Chat`：新建对话，支持直接输入 Prompt、选择图片附件，并可按需指定运行模型。
   - `Search DSH Chat`：检索 DSH 历史会话（支持按标题、Session ID、工作目录关键词即时过滤），回车直接进入该对话界面。
   - `Open Last DSH Chat`：一键直达最近一次活跃的 DSH 对话。

2. **通用对话交互界面 (ChatView)**：
   - 完整加载与展示多轮对话历史。
   - **动态 Agent 状态感知区**：自动每 2.5 秒轮询 Agent 状态，区分显示 **`文字生成/思考`**、**`写文件`**、**`检索搜索`**、**`执行命令`** 与 **`等待输入`**，告别长任务等待时的假死或超时。
   - **快捷跳转 DSH Web**：提供 `⌘ + O` 快捷键，一键在浏览器打开当前对话并定位。
   - **模型切换器**：通过 `⌘ + M` 打开可用模型子菜单，或在新建表单下拉框中切换当前会话所用的 LLM 模型。
   - **图片输入与占位展示**：支持附带本地图片（PNG/JPEG/WebP/GIF），历史记录中自动展示图片占位符及附件文件名。

---

## 📁 目录结构

```
projects/dsh_raycast/
├── dsh-raycast-bridge/      # DSH 宿主回环 HTTP 插件
│   ├── package.json
│   └── lib/index.js
├── raycast-dsh/             # Raycast 原生扩展
│   ├── package.json
│   └── src/
│       ├── api.ts           # DSH Bridge 交互客户端
│       ├── ChatView.tsx      # 通用对话与表单视图
│       ├── new-chat.tsx      # New DSH Chat 命令
│       ├── search-chat.tsx   # Search DSH Chat 命令
│       └── open-last-chat.tsx# Open Last DSH Chat 命令
├── install-bridge.sh        # Bridge 安装/更新脚本
└── README.md
```

---

## 🚀 安装与使用

### 第一步：同步 Bridge 插件并重启 DSH Web

因为更新了 Bridge 路由逻辑，请在宿主终端运行：

```bash
cd /Users/a67_68/projects/dsh_raycast
./install-bridge.sh
```

若 DSH 正在运行，请重启 `dsh web` 以加载最新的 Bridge 插件。

### 第二步：在 Raycast 中以开发模式加载

在终端执行：

```bash
cd /Users/a67_68/projects/dsh_raycast/raycast-dsh
npx ray develop
```

Raycast 会自动感知并加载这 3 个命令：
- **`New DSH Chat`**
- **`Search DSH Chat`**
- **`Open Last DSH Chat`**
