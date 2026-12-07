import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const artifacts = fileURLToPath(new URL("../../artifacts/", import.meta.url));
const destination = path.join(artifacts, "desktop-commands");
mkdirSync(artifacts, { recursive: true });
if (!existsSync(destination)) {
  const stage = mkdtempSync(path.join(artifacts, ".desktop-commands-"));
  try {
    const workspace = path.join(stage, "workspace");
    const scripts = Object.fromEntries(
      ["build:main:types", "typecheck:renderer", "i18n:keys"].map(name => [name, "node --version"]),
    );
    const files = {
      "package.json": JSON.stringify({ name: "desktop-commands-fixture", private: true, scripts }),
      "src/renderer/styles/navigation.css": "",
      "test/chat-work-panel.test.mjs": "",
      "test/renderer-build.test.mjs": "",
      "backend/market.mjs": "",
      "frontend/app.js": "",
      "frontend/icon.svg": "<svg/>",
      "assets/icon.svg": "<svg/>",
      "print_p1.png": "",
      "print_p2.png": "",
    };
    for (const [name, contents] of Object.entries(files)) {
      const target = path.join(workspace, name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    execFileSync("git", ["init", "--quiet", "--template=", workspace]);
    const chat = path.join(stage, "chat");
    mkdirSync(chat);
    writeFileSync(path.join(chat, "sidebar-indent-fix.patch"), "");
    writeFileSync(path.join(chat, "test-run.tap"), "");
    writeFileSync(path.join(chat, "project-service-indicator.svg"), "<svg/>");
    renameSync(stage, destination);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
// Older fixtures share the same workspace and can be upgraded in place.
const workspace = path.join(destination, "workspace");
for (const name of [
  "test/sidebar-drop-inspection.test.mjs",
  "test/marketplace.test.mjs",
  "test/sidebar-file-drop.test.mjs",
  "tests/game.test.mjs",
  "src/features/composer/hooks/useComposerSend.test.ts",
  "src/features/composer/hooks/useSteerLifecycle.test.ts",
  "qa/sidebar-drop.mjs",
]) {
  const target = path.join(workspace, name);
  mkdirSync(path.dirname(target), { recursive: true });
  if (!existsSync(target)) writeFileSync(target, "// sidebar-drop\n", { flag: "wx" });
}
const manifestPath = path.join(workspace, "package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const missing = ["architecture:check", "i18n:check", "test"].filter(name => !(name in manifest.scripts));
if (missing.length) {
  for (const name of missing) manifest.scripts[name] = "node --version";
  const stage = mkdtempSync(path.join(artifacts, ".desktop-package-"));
  try {
    const updated = path.join(stage, "package.json");
    writeFileSync(updated, JSON.stringify(manifest));
    renameSync(updated, manifestPath);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

const project = path.join(destination, "npx-local");
if (!existsSync(project)) {
  const stage = mkdtempSync(path.join(destination, ".npx-local-"));
  try {
    const projectManifest = { name: "npx-local-fixture", private: true, devDependencies: {} };
    for (const [name, binary, entry] of [
      ["typescript", "tsc", "bin/tsc"],
      ["jest", "jest", "bin/jest.js"],
    ]) {
      const pkg = path.join(stage, "vendor", name);
      mkdirSync(path.join(pkg, "bin"), { recursive: true });
      writeFileSync(path.join(pkg, "package.json"), JSON.stringify({
        name, version: "1.0.0", bin: { [binary]: entry },
      }));
      writeFileSync(path.join(pkg, entry), "#!/usr/bin/env node\n", { mode: 0o755 });
      projectManifest.devDependencies[name] = "file:vendor/" + name;
    }
    writeFileSync(path.join(stage, "package.json"), JSON.stringify(projectManifest));
    const hooks = path.join(stage, "src/features/composer/hooks");
    mkdirSync(hooks, { recursive: true });
    for (const name of ["useComposerSend.test.ts", "useSteerLifecycle.test.ts"]) {
      writeFileSync(path.join(hooks, name), "");
    }
    writeFileSync(path.join(stage, "tsconfig.json"), JSON.stringify({ include: ["src"] }));
    // npm creates the same local bin links or Windows shims as an ordinary install.
    const args = ["install", "--offline", "--install-links", "--bin-links", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund"];
    if (process.platform === "win32") {
      execFileSync("cmd.exe", ["/d", "/c", "npm.cmd", ...args], { cwd: stage });
    } else {
      execFileSync("npm", args, { cwd: stage });
    }
    renameSync(stage, project);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}


console.log(destination);
