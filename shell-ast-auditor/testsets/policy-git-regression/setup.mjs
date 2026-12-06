import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const artifacts = fileURLToPath(new URL("../../artifacts/", import.meta.url));
mkdirSync(artifacts, { recursive: true });
const destination = path.join(artifacts, "git-review");
if (existsSync(destination)) {
  if (!existsSync(path.join(destination, "source/agwui-protocol/.git/HEAD")) ||
      !existsSync(path.join(destination, "task/agwui-protocol"))) {
    throw new Error("已有 git-review 目录缺少夹具，请先检查该目录");
  }
  console.log(destination);
} else {
  const stage = mkdtempSync(path.join(artifacts, ".git-review-"));
  try {
    const repo = path.join(stage, "source/agwui-protocol");
    const docs = path.join(repo, "docs");
    const dictionaries = path.join(repo, "src/shared/i18n/dictionaries");
    for (const dir of [docs, dictionaries, path.join(stage, "task/agwui-protocol")])
      mkdirSync(dir, { recursive: true });
    const git = (...args) => execFileSync("git", args, {
      cwd: repo, env: { PATH: "/usr/bin:/bin", HOME: stage, GIT_CONFIG_NOSYSTEM: "1" },
    });
    git("init", "-q", "-b", "main", "--template=");
    writeFileSync(path.join(docs, "15-协议数据-WebSocket传输协议.md"), "# WebSocket\n");
    for (const name of ["zhCN", "enUS"])
      writeFileSync(path.join(dictionaries, name + ".ts"), "export default {}\n");
    git("add", "--", "docs", "src");
    git("-c", "user.name=Auditor", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
    git("clone", "-q", "--bare", ".", "../../remote.git");
    git("remote", "add", "origin", "../../remote.git");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    for (const [name, label] of [["zhCN", "设置"], ["enUS", "Settings"]])
      writeFileSync(path.join(dictionaries, name + ".ts"), `export default { settings: "${label}" }\n`);
    renameSync(stage, destination);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  console.log(destination);
}
