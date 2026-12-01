import { useState } from "react";

export function InputPanel({ onOpen, busy, initialPath }: { onOpen: (path: string) => void; busy: boolean; initialPath: string }) {
  const [path, setPath] = useState(initialPath);
  return (
    <form className="directory-form" onSubmit={event => { event.preventDefault(); if (path.trim()) onOpen(path.trim()); }}>
      <label className="visually-hidden" htmlFor="directory-input">本机目录路径</label>
      <input id="directory-input" type="text" value={path} onChange={event => setPath(event.target.value)}
        placeholder="本机目录路径，如 ~/chats" spellCheck={false} autoComplete="off" />
      <button className="btn btn-primary" disabled={!path.trim() || busy}>{busy ? "正在打开…" : "打开目录"}</button>
    </form>
  );
}
