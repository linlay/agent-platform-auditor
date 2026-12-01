import { describe, expect, test } from "vitest";
import { directoryView, indexChat, initialFilter, PAGE_SIZE, provisionalChat } from "./chatDirectory";

const modified = 1_780_000_000_000;
describe("Platform chat directory", () => {
  test("searches titles, IDs, queries and message blocks without retaining the body", async () => {
    const lines = [
      JSON.stringify({ _type: "react", updatedAt: 1_781_000_000_040, messages: [{ role: "assistant", content: [{ type: "text", text: "Final Answer" }] }] }),
      "broken",
      JSON.stringify({ _type: "query", title: "题目", chatId: "stored-id", updatedAt: 1_781_000_000_000, query: { message: "开场" } })
    ];
    for (const query of ["题目", "STORED-ID", "export.JSONL", "final answer", "开场", ""]) {
      const chat = await indexChat(lines, provisionalChat("export.jsonl", 0, modified), query.toLowerCase());
      expect(chat.meta).toMatchObject({ title: "题目", source: "日志时间", time: 1_781_000_000_040 });
      expect(chat.searchText).not.toContain("final answer");
      expect(directoryView([chat], { ...initialFilter, query }, new Set(chat.bodyMatch ? [0] : [])).total).toBe(1);
    }
  });

  test("rejects seconds, out-of-range values and string timestamps; labels fallbacks", async () => {
    const chat = provisionalChat("dirty.jsonl", 0, modified);
    const records = [1_780_000_000, "1780000001234", 1e20].map(updatedAt => JSON.stringify({ _type: "event", updatedAt }));
    expect((await indexChat(records, chat, "")).meta).toMatchObject({ source: "文件时间", time: chat.meta.time });
    records.push(JSON.stringify({ _type: "react", messages: [{ ts: 1_780_000_050_000 }] }));
    expect((await indexChat(records, chat, "")).meta).toMatchObject({ source: "日志时间", time: 1_780_000_050_000 });
  });

  test("orders ties and unknown times deterministically and navigates across pages", () => {
    const chats = ["b", "a", "z"].map((name, id) => provisionalChat(name + ".jsonl", id, id === 2 ? 0 : modified));
    for (const order of ["asc", "desc"] as const) {
      expect(directoryView(chats, { ...initialFilter, order }).rows.map(row => row.id)).toEqual([1, 0, 2]);
    }
    const many = Array.from({ length: PAGE_SIZE + 1 }, (_, id) => provisionalChat(`${id}.jsonl`, id, modified + id));
    const last = directoryView(many, { ...initialFilter, order: "asc", selected: PAGE_SIZE, page: 1 });
    expect(last.rows).toHaveLength(1);
    expect(last.previous).toBe(PAGE_SIZE - 1);
    expect(last.next).toBeNull();
  });
});
