import { getPreferenceValues } from "@raycast/api";

export interface Preferences {
  dshHost?: string;
  agentPreset?: string;
}

export interface NewChatResponse {
  ok: boolean;
  sessionId?: string;
  reason?: "idle" | "input-required" | "timeout";
  reply?: string;
  dshUrl?: string;
  error?: string;
}

export async function sendToDsh(prompt: string): Promise<NewChatResponse> {
  const prefs = getPreferenceValues<Preferences>();
  const host = (prefs.dshHost || "http://127.0.0.1:3080").replace(/\/+$/, "");
  const preset = prefs.agentPreset || "standard";

  const url = `${host}/raycast/new-chat`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      prompt,
      agentPreset: preset,
      timeoutMs: 40000,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }

  return (await res.json()) as NewChatResponse;
}
