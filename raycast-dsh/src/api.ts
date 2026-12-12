import { getPreferenceValues } from "@raycast/api";
import fs from "node:fs/promises";

export interface Preferences {
  dshHost?: string;
  agentPreset?: string;
}

export interface SessionItem {
  sessionId: string;
  title: string;
  updatedAt: number;
  running: boolean;
  blank: boolean;
  isArchived: boolean;
  cwd?: string;
  workspaceId?: string | null;
  workspaceTitle?: string;
  matchedSnippet?: string | null;
  matched?: boolean;
  dshUrl: string;
}

export interface SessionListResult {
  items: SessionItem[];
  indexing: boolean;
  indexed: number;
}

export type SessionFilterMode = "week_active" | "all";

export interface ModelOption {
  provider: string;
  providerName: string;
  model: string;
  modelName: string;
  description?: string;
}

export interface AgentStatus {
  stateKind: "generating" | "writing" | "searching" | "executing" | "idle" | "unknown";
  detail: string;
}

export interface ConversationMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  time?: number;
  images?: string[];
}

export interface SessionDetailResponse {
  ok: boolean;
  sessionId: string;
  running: boolean;
  status: AgentStatus;
  messages: ConversationMessage[];
  dshUrl: string;
  error?: string;
}

export interface ImageData {
  mediaType: string;
  data: string; // base64
  name?: string;
}

function getBaseUrl(): string {
  const prefs = getPreferenceValues<Preferences>();
  return (prefs.dshHost || "http://127.0.0.1:3080").replace(/\/+$/, "");
}

/**
 * 获取会话列表（支持筛选模式与全文检索）
 */
export async function fetchSessions(params?: {
  filterMode?: SessionFilterMode;
  query?: string;
}): Promise<SessionListResult> {
  const baseUrl = getBaseUrl();
  const searchParams = new URLSearchParams();
  if (params?.filterMode) searchParams.set("filterMode", params.filterMode);
  if (params?.query) searchParams.set("q", params.query);

  const url = `${baseUrl}/raycast/sessions?${searchParams.toString()}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to list sessions: ${res.statusText}`);
  }
  const data = (await res.json()) as {
    ok: boolean;
    items?: SessionItem[];
    indexing?: boolean;
    indexed?: number;
    error?: string;
  };
  if (!data.ok) {
    throw new Error(data.error || "Failed to list sessions");
  }
  return {
    items: data.items || [],
    indexing: data.indexing === true,
    indexed: data.indexed || 0,
  };
}

/**
 * 获取所有可用模型与默认模型
 */
export async function fetchModels(): Promise<{
  defaultModel?: { provider: string; model: string };
  models: ModelOption[];
}> {
  const baseUrl = getBaseUrl();
  const res = await fetch(`${baseUrl}/raycast/models`);
  if (!res.ok) {
    throw new Error(`Failed to load models: ${res.statusText}`);
  }
  const data = (await res.json()) as {
    ok: boolean;
    defaultModel?: { provider: string; model: string };
    models?: ModelOption[];
    error?: string;
  };
  if (!data.ok) {
    throw new Error(data.error || "Failed to load models");
  }
  return {
    defaultModel: data.defaultModel,
    models: data.models || [],
  };
}

/**
 * 切换指定会话的模型
 */
export async function selectSessionModel(
  sessionId: string,
  provider: string,
  model: string
): Promise<void> {
  const baseUrl = getBaseUrl();
  const res = await fetch(`${baseUrl}/raycast/select-model`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, provider, model }),
  });
  const data = (await res.json()) as { ok: boolean; error?: string };
  if (!data.ok) {
    throw new Error(data.error || "Failed to select model");
  }
}

/**
 * 获取会话详情、消息历史与当前 agent 实时状态
 */
export async function fetchSessionDetail(sessionId: string): Promise<SessionDetailResponse> {
  const baseUrl = getBaseUrl();
  const res = await fetch(`${baseUrl}/raycast/session-detail?sessionId=${encodeURIComponent(sessionId)}`);
  if (!res.ok) {
    throw new Error(`Failed to get session detail: ${res.statusText}`);
  }
  const data = (await res.json()) as SessionDetailResponse;
  if (!data.ok) {
    throw new Error(data.error || "Failed to get session detail");
  }
  return data;
}

/**
 * 投递消息（支持指定已有会话或新建会话，支持图片与模型切换）
 */
export async function sendPrompt(params: {
  sessionId?: string;
  prompt: string;
  images?: ImageData[];
  agentPreset?: string;
  modelSelection?: { provider: string; model: string };
}): Promise<{ ok: boolean; sessionId: string; dshUrl: string }> {
  const baseUrl = getBaseUrl();
  const prefs = getPreferenceValues<Preferences>();

  const res = await fetch(`${baseUrl}/raycast/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: params.sessionId,
      prompt: params.prompt,
      images: params.images,
      agentPreset: params.agentPreset || prefs.agentPreset || "standard",
      modelSelection: params.modelSelection,
    }),
  });

  const data = (await res.json()) as {
    ok: boolean;
    sessionId?: string;
    dshUrl?: string;
    error?: string;
  };

  if (!data.ok || !data.sessionId) {
    throw new Error(data.error || "Failed to send prompt");
  }

  return {
    ok: true,
    sessionId: data.sessionId,
    dshUrl: data.dshUrl || `${baseUrl}/session/${data.sessionId}`,
  };
}

/**
 * 从本地路径或剪贴板文件读取图片为 Base64
 */
export async function readImageFileAsBase64(filePath: string): Promise<ImageData> {
  const cleanPath = filePath.replace(/^file:\/\//, "").trim();
  const buffer = await fs.readFile(cleanPath);
  let mediaType = "image/png";
  if (cleanPath.endsWith(".jpg") || cleanPath.endsWith(".jpeg")) mediaType = "image/jpeg";
  if (cleanPath.endsWith(".webp")) mediaType = "image/webp";
  if (cleanPath.endsWith(".gif")) mediaType = "image/gif";

  return {
    mediaType,
    data: buffer.toString("base64"),
    name: cleanPath.split("/").pop() || "image.png",
  };
}
