import { constants } from "node:fs";
import { open, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { directoryView, indexChat, provisionalChat } from "../src/domain/chatDirectory";
import type { DirectoryFilter, DirectoryResponse, IndexedChat } from "../src/domain/chatDirectory";

export class LocalDirectory {
  private indexed = 0;
  private searched = 0;
  private needle = "";
  private matches = new Set<number>();
  private running = false;
  private stopped = false;
  private read: AbortController | null = null;

  private constructor(readonly path: string, private chats: IndexedChat[]) {}

  static async open(input: string, base: string) {
    const expanded = input === "~" ? homedir() : input.startsWith("~/") ? path.join(homedir(), input.slice(2)) : input;
    const root = await realpath(path.resolve(base, expanded));
    const entries = await readdir(root, { withFileTypes: true });
    const chats = entries.filter(entry => entry.isFile() && /^.+\.jsonl$/i.test(entry.name))
      .map((entry, id) => provisionalChat(entry.name, id));
    const directory = new LocalDirectory(root, chats);
    directory.startScan();
    return directory;
  }

  get count() { return this.chats.length; }

  async openChat(id: number) {
    const chat = this.chats[id];
    if (!chat || await realpath(this.path) !== this.path) throw new Error("会话路径已更改，请重新打开目录");
    const handle = await open(path.join(this.path, chat.meta.name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new Error("所选会话已不再是普通文件");
      return { handle, modified: Math.trunc(stat.mtimeMs) };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  view(filter: DirectoryFilter): DirectoryResponse {
    const needle = filter.query.trim().toLowerCase();
    if (this.needle !== needle) {
      this.needle = needle;
      this.searched = 0;
      this.matches.clear();
      this.read?.abort();
      this.startScan();
    }
    return {
      ...directoryView(this.chats, filter, this.matches),
      indexed: this.indexed, searched: this.searched,
      selectedName: filter.selected === null ? null : this.chats[filter.selected]?.meta.name ?? null
    };
  }

  close() {
    this.stopped = true;
    this.read?.abort();
  }

  private startScan() {
    if (!this.running) void this.scan();
  }

  // Keep summaries and matching IDs. Even a large directory's conversation bodies stay on disk.
  private async scan() {
    this.running = true;
    try {
      while (!this.stopped) {
        const needle = this.needle;
        const id = needle ? this.searched : this.indexed;
        if (id >= this.count) break;
        const chat = this.chats[id];
        if (needle && id < this.indexed && chat.searchText.includes(needle)) {
          this.searched++;
          continue;
        }
        const controller = new AbortController();
        this.read = controller;
        try {
          const { handle, modified } = await this.openChat(id);
          try {
            controller.signal.throwIfAborted();
            const stream = handle.createReadStream({ encoding: "utf8", signal: controller.signal, autoClose: false });
            const lines = createInterface({ input: stream, crlfDelay: Infinity });
            try {
              const scanned = await indexChat(lines, provisionalChat(chat.meta.name, id, modified), needle);
              if (!controller.signal.aborted) {
                this.chats[id] = { meta: scanned.meta, searchText: scanned.searchText };
                if (scanned.bodyMatch) this.matches.add(id);
              }
            } finally {
              lines.close();
              stream.destroy();
            }
          } finally {
            await handle.close();
          }
        } catch {
          if (!controller.signal.aborted) chat.meta.readError = true;
        }
        if (!controller.signal.aborted) {
          this.indexed = Math.max(this.indexed, id + 1);
          if (needle) this.searched++;
        }
      }
    } finally {
      this.read = null;
      this.running = false;
    }
  }
}
