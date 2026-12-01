// @vitest-environment node
import { expect, test, vi } from "vitest";
import path from "node:path";
import { initialFilter } from "../src/domain/chatDirectory";
import { LocalDirectory } from "./localDirectory";

test("reads only top-level chat files and streams searches in a local directory", async () => {
  const base = path.join(__dirname, "../test/fixtures");
  const dir = await LocalDirectory.open("chats", base);
  try {
    expect(dir.count).toBe(2);
    await vi.waitFor(() => expect(dir.view(initialFilter).indexed).toBe(2));
    for (const [query, total] of [["白鹭", 1], ["仅在旁路", 0], ["缺少时间", 1]] as const) {
      const filter = { ...initialFilter, query };
      await vi.waitFor(() => expect(dir.view(filter).searched).toBe(2));
      expect(dir.view(filter).total).toBe(total);
    }
    const [row] = dir.view({ ...initialFilter, order: "asc" }).rows;
    const { handle } = await dir.openChat(row.id);
    try { expect(await handle.readFile("utf8")).toContain("白鹭"); }
    finally { await handle.close(); }
  } finally { dir.close(); }
});
