import type { DirectoryFilter, DirectoryResponse, OpenDirectory } from "./domain/chatDirectory";

const base = import.meta.env.BASE_URL + "api/local-chats";
const headers = { "X-Schema-Auditor": "local" };

async function localFetch(url: string, options?: RequestInit) {
  const response = await fetch(url, { ...options, headers: { ...headers, ...options?.headers } });
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(data?.error || `本地服务返回 HTTP ${response.status}`);
  }
  return response;
}

export async function openDirectory(path: string): Promise<OpenDirectory> {
  const response = await localFetch(base, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path })
  });
  return response.json();
}

export function closeDirectory(token: string) {
  void fetch(`${base}/${token}`, { method: "DELETE", headers, keepalive: true }).catch(() => undefined);
}

export async function directoryPage(token: string, filter: DirectoryFilter, signal: AbortSignal): Promise<DirectoryResponse> {
  const params = new URLSearchParams({ order: filter.order, q: filter.query, page: String(filter.page) });
  if (filter.selected !== null) params.set("selected", String(filter.selected));
  const response = await localFetch(`${base}/${token}?${params}`, { signal });
  return response.json();
}

export async function readChat(token: string, id: number): Promise<string> {
  const response = await localFetch(`${base}/${token}/${id}`);
  return response.text();
}
