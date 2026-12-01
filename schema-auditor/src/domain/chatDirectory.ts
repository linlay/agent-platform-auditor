import { compactText, isPlainObject } from "./utils";

export interface ChatMetadata {
  id: number;
  name: string;
  title: string;
  time: number | null;
  source: "日志时间" | "文件时间" | "时间未知";
  readError?: boolean;
}

export interface IndexedChat {
  meta: ChatMetadata;
  searchText: string;
}

function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1e12 && value <= 8.64e15;
}

export function provisionalChat(name: string, id: number, modified = 0): IndexedChat {
  const time = Number.isSafeInteger(modified) && modified > 0 && modified <= 8.64e15 ? modified : null;
  return {
    meta: { id, name, title: "", time, source: time === null ? "时间未知" : "文件时间" },
    searchText: name.toLowerCase()
  };
}

export async function indexChat(lines: AsyncIterable<string> | Iterable<string>, initial: IndexedChat, needle: string) {
  const identifiers = new Set([initial.searchText]);
  let bodyMatch = false;
  let firstMessage = "";
  let title = "";
  let updated: number | null = null;
  let nestedTime: number | null = null;

  function addText(value: unknown, userMessage = false) {
    if (typeof value !== "string" || !value.trim()) return;
    if (!bodyMatch && needle) bodyMatch = value.toLowerCase().includes(needle);
    if (!firstMessage && userMessage) firstMessage = compactText(value, 80);
  }

  for await (const line of lines) {
    if (!line.trim()) continue;
    let record: unknown;
    try {
      record = JSON.parse(line.trim());
    } catch {
      continue; // The audit reports the exact malformed line when the chat opens.
    }
    if (!isPlainObject(record) || typeof record._type !== "string") continue;
    if (validTime(record.updatedAt)) updated = Math.max(updated ?? 0, record.updatedAt);
    if (typeof record.chatId === "string") identifiers.add(record.chatId.toLowerCase());
    const label = record.chatName ?? record.title;
    if (typeof label === "string" && label.trim()) {
      title = compactText(label, 80);
      addText(label);
    }
    if (isPlainObject(record.query)) addText(record.query.message, true);
    if (isPlainObject(record.steer)) addText(record.steer.message, true);
    if (isPlainObject(record.event) && validTime(record.event.timestamp)) {
      nestedTime = Math.max(nestedTime ?? 0, record.event.timestamp);
    }
    if (!Array.isArray(record.messages)) continue;
    for (const message of record.messages) {
      if (!isPlainObject(message)) continue;
      if (validTime(message.ts)) nestedTime = Math.max(nestedTime ?? 0, message.ts);
      if (message.role !== "user" && message.role !== "assistant") continue;
      if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (isPlainObject(part)) addText(part.text, message.role === "user");
        }
      } else {
        addText(message.content, message.role === "user");
      }
    }
  }
  const time = updated ?? nestedTime;
  return {
    meta: { ...initial.meta, title: title || firstMessage, time: time ?? initial.meta.time, source: time === null ? initial.meta.source : "日志时间" },
    searchText: [...identifiers, title.toLowerCase(), firstMessage.toLowerCase()].join("\n"),
    bodyMatch
  };
}

export const PAGE_SIZE = 50;
export interface DirectoryFilter {
  query: string;
  order: "asc" | "desc";
  page: number;
  selected: number | null;
}

export const initialFilter: DirectoryFilter = { query: "", order: "desc", page: 0, selected: null };

export function directoryView(chats: IndexedChat[], filter: DirectoryFilter, bodyMatches?: ReadonlySet<number>) {
  const needle = filter.query.trim().toLowerCase();
  const matches = chats.filter(chat => !needle || chat.searchText.includes(needle) || bodyMatches?.has(chat.meta.id));
  matches.sort((a, b) => {
    const left = a.meta.time;
    const right = b.meta.time;
    if (left === null && right !== null) return 1;
    if (right === null && left !== null) return -1;
    if (left !== null && right !== null && left !== right) return filter.order === "asc" ? left - right : right - left;
    if (a.meta.name === b.meta.name) return 0;
    return a.meta.name < b.meta.name ? -1 : 1;
  });
  const position = matches.findIndex(chat => chat.meta.id === filter.selected);
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const page = Math.min(filter.page, pages - 1);
  return {
    rows: matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(chat => chat.meta),
    page, pages, total: matches.length, position,
    previous: position > 0 ? matches[position - 1].meta.id : null,
    next: position >= 0 ? matches[position + 1]?.meta.id ?? null : null
  };
}

export interface OpenDirectory {
  token: string;
  path: string;
  count: number;
}

export type DirectoryResponse = ReturnType<typeof directoryView> & {
  indexed: number;
  searched: number;
  selectedName: string | null;
};
