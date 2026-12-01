import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import type { Plugin, PreviewServer, ViteDevServer } from "vite";
import { LocalDirectory } from "./localDirectory";

const endpoint = "/api/local-chats";

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function localRequest(req: IncomingMessage): boolean {
  const host = req.headers.host ?? "";
  const peer = req.socket.remoteAddress ?? "";
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)
    && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
    && (!req.headers.origin || req.headers.origin === `http://${host}`)
    && req.headers["x-schema-auditor"] === "local";
}

async function readPath(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    const chunk: Buffer = Buffer.isBuffer(part) ? part : Buffer.from(part);
    size += chunk.byteLength;
    if (size > 16384) throw new Error("目录路径过长");
    parts.push(chunk);
  }
  const data: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
  if (!data || typeof data !== "object" || !("path" in data) || typeof data.path !== "string" || !data.path.trim()) {
    throw new Error("请输入本机 chats 目录路径");
  }
  return data.path.trim();
}

function install(server: ViteDevServer | PreviewServer) {
  const sessions = new Map<string, { dir: LocalDirectory; used: number }>();
  function close(token: string) {
    sessions.get(token)?.dir.close();
    sessions.delete(token);
  }
  // Also reclaim abandoned tabs if a browser exits before sending its close request.
  const reap = setInterval(() => {
    for (const [token, session] of sessions) if (Date.now() - session.used > 2 * 3600_000) close(token);
  }, 60_000);
  reap.unref();
  server.httpServer?.once("close", () => {
    clearInterval(reap);
    for (const key of sessions.keys()) close(key);
  });

  server.middlewares.use(endpoint, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!localRequest(req)) return send(res, 403, { error: "仅支持本机工作台访问" });
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "POST" && url.pathname === "/") {
        const dir = await LocalDirectory.open(await readPath(req), server.config.root);
        if (res.destroyed) { dir.close(); return; }
        const token = randomUUID();
        sessions.set(token, { dir, used: Date.now() });
        return send(res, 200, { token, path: dir.path, count: dir.count });
      }
      const match = /^\/([a-f0-9-]+)(?:\/(\d+))?$/.exec(url.pathname);
      const session = match && sessions.get(match[1]);
      if (!match || !session) return send(res, 404, { error: "目录已关闭，请重新打开目录" });
      session.used = Date.now();
      if (req.method === "DELETE" && !match[2]) {
        close(match[1]);
        res.writeHead(204).end();
        return;
      }
      if (req.method !== "GET") return send(res, 405, { error: "请求方法无效" });
      if (match[2]) {
        const id = Number(match[2]);
        if (id >= session.dir.count) return send(res, 404, { error: "未找到该会话" });
        const { handle } = await session.dir.openChat(id);
        try {
          res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
          await pipeline(handle.createReadStream(), res);
        } finally {
          await handle.close();
        }
        return;
      }
      const args = url.searchParams;
      const selected = args.has("selected") ? Number(args.get("selected")) : null;
      const page = Number(args.get("page") ?? "0");
      if (!Number.isSafeInteger(page) || page < 0 || (selected !== null && !Number.isSafeInteger(selected))) {
        return send(res, 400, { error: "分页参数无效" });
      }
      return send(res, 200, session.dir.view({
        order: args.get("order") === "asc" ? "asc" : "desc", query: args.get("q") ?? "", page, selected
      }));
    } catch (error) {
      if (!res.headersSent && !res.destroyed) send(res, 400, { error: error instanceof Error ? error.message : "本地读取失败" });
    }
  });
}

export function localChatsPlugin(): Plugin {
  return { name: "local-chat-directory", configureServer: install, configurePreviewServer: install };
}
