import { useEffect, useRef, useState } from "react";
import { InputPanel } from "./components/InputPanel";
import { ChatReview } from "./components/ChatReview";
import { TopBar } from "./components/TopBar";
import { initialFilter, PAGE_SIZE } from "./domain/chatDirectory";
import type { DirectoryFilter, DirectoryResponse, OpenDirectory } from "./domain/chatDirectory";
import { trackScrolling } from "./appearance";

import { closeDirectory, directoryPage, openDirectory } from "./localChats";

const dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium", hour12: false });

export default function App() {
  useEffect(trackScrolling, []);
  const [directory, setDirectory] = useState<OpenDirectory | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const generation = useRef(0);
  const current = useRef<OpenDirectory | null>(null);
  useEffect(() => {
    function release() {
      generation.current++;
      if (current.current) closeDirectory(current.current.token);
      current.current = null;
    }
    const leave = (event: PageTransitionEvent) => { if (!event.persisted) release(); };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); release(); };
  }, []);
  async function open(path: string) {
    const request = ++generation.current;
    setOpening(true);
    setOpenError("");
    try {
      const next = await openDirectory(path);
      if (generation.current !== request) { closeDirectory(next.token); return; }
      if (current.current) closeDirectory(current.current.token);
      current.current = next;
      setDirectory(next);
    } catch (error) {
      if (generation.current === request) setOpenError(error instanceof Error ? error.message : "打开失败");
    } finally {
      if (generation.current === request) setOpening(false);
    }
  }
  return <>
    <TopBar />
    <Workbench key={directory?.token ?? "empty"} directory={directory}
      input={<InputPanel key={directory?.path} onOpen={open} busy={opening} initialPath={directory?.path ?? ""} />} openError={openError} />
  </>;
}

function Workbench({ directory, input, openError }: {
  directory: OpenDirectory | null; input: React.ReactNode; openError: string;
}) {
  const [filter, setFilter] = useState<DirectoryFilter>(initialFilter);
  const [snapshot, setSnapshot] = useState<{ filter: DirectoryFilter; page: DirectoryResponse } | null>(null);
  const [error, setError] = useState("");
  const [pendingQuery, setPendingQuery] = useState("");
  const count = directory?.count ?? 0;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilter(previous => previous.query === pendingQuery ? previous : { ...previous, query: pendingQuery, page: 0 });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [pendingQuery]);
  useEffect(() => {
    if (!directory || !directory.count) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh(dir: OpenDirectory) {
      try {
        const page = await directoryPage(dir.token, filter, controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot({ filter, page });
        setError("");
        if (page.indexed < dir.count || (filter.query.trim() && page.searched < dir.count)) {
          timer = window.setTimeout(() => void refresh(dir), 250);
        }
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "读取目录失败");
      }
    }
    void refresh(directory);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [directory, filter]);

  function changeFilter(change: Partial<DirectoryFilter>) {
    setFilter(previous => ({ ...previous, ...change }));
  }
  const result = snapshot?.page;
  const view = snapshot?.filter === filter && pendingQuery === filter.query ? result : null;
  const selectedName = snapshot?.filter.selected === filter.selected ? result?.selectedName : null;
  const searching = Boolean(filter.query.trim());
  function navigate(id: number | null, position: number) {
    if (id !== null) changeFilter({ selected: id, page: Math.floor(position / PAGE_SIZE) });
  }

  return (
    <main className="main-layout">
      <aside className="left-panel" aria-label="聊天目录">
        <div className="directory-controls">
          <div className="directory-heading">
            <h2>聊天目录</h2>
          </div>
          {input}
          {openError && <p className="input-error" role="alert">打开失败 · {openError}</p>}
          <input type="search" aria-label="搜索会话" placeholder="搜索 ID、文件名或正文…" value={pendingQuery}
            disabled={!count} onChange={event => setPendingQuery(event.target.value)} />
          <div className="list-tools">
            <span>{pendingQuery ? `匹配 ${view?.total ?? "…"} / ${count}` : `${count} 个会话`}</span>
            <select aria-label="聊天时间排序" value={filter.order} disabled={!count}
              onChange={event => changeFilter({ order: event.target.value as DirectoryFilter["order"], page: 0 })}>
              <option value="desc">时间 · 从新到旧</option><option value="asc">时间 · 从旧到新</option>
            </select>
          </div>
        </div>
        {error && <p className="input-error" role="alert">{error}</p>}
        {!error && count > 0 && (searching ? (result?.searched ?? 0) : (result?.indexed ?? 0)) < count && <p className="index-status" role="status">{searching ? "正在查找正文" : "正在读取会话时间"} · {(searching ? result?.searched : result?.indexed) ?? 0}/{count}</p>}
        <div className="chat-list" aria-busy={result !== view}>
          {result?.rows.map(row => <button type="button" key={row.id} className="chat-row" aria-pressed={row.id === filter.selected}
            onClick={() => changeFilter({ selected: row.id })}>
            <strong>{row.title || row.name.slice(0, -6)}</strong><code>{row.name}</code>
            <small>{row.readError ? "读取失败 · " : ""}{row.source}{row.time !== null && ` · ${dateTime.format(row.time)}`}</small>
          </button>)}
          {view?.total === 0 && <p className="list-empty">没有匹配的会话</p>}
        </div>
        {view && view.pages > 1 && <nav className="pager" aria-label="会话列表分页">
          <button className="btn" disabled={!view.page} onClick={() => changeFilter({ page: view.page - 1 })}>上一页</button>
          <span>{view.page + 1} / {view.pages}</span>
          <button className="btn" disabled={view.page + 1 === view.pages} onClick={() => changeFilter({ page: view.page + 1 })}>下一页</button>
        </nav>}
      </aside>
      <section className="chat-review" aria-label="会话审阅">
        {filter.selected !== null && directory ? <>
          <div className="review-heading">
            <h2 title={selectedName ?? ""}>{selectedName ?? "读取中…"}</h2>
            <nav aria-label="逐个审阅">
              {view && <span>{view.position < 0 ? "当前会话不在搜索结果中" : `${view.position + 1} / ${view.total}`}</span>}
              <button className="btn" disabled={view?.previous == null} onClick={() => view && navigate(view.previous, view.position - 1)}>上一条</button>
              <button className="btn" disabled={view?.next == null} onClick={() => view && navigate(view.next, view.position + 1)}>下一条</button>
            </nav>
          </div>
          <ChatReview key={filter.selected} token={directory.token} id={filter.selected} />
        </> : <div className="review-empty">
          <span className="folder-icon" aria-hidden="true" />
          <h2>{!directory ? "打开聊天目录" : !count ? "目录中没有聊天文件" : "选择一个会话"}</h2>
          <p>{!directory ? "在左侧输入 Agent Platform 的 chats 目录路径，由本机服务直接读取。" : !count ? "请选择直接包含 <chatId>.jsonl 文件的 chats 目录。" : "从左侧列表打开聊天，查看审计问题、时间线和原始记录。"}</p>
        </div>}
      </section>
    </main>
  );
}
