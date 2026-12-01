# 审阅工作台

把方案、配置和验收说明保存为审阅事项。工作台提供标题搜索、状态筛选、编辑、归档和恢复。包内 Platform Agent 按审阅清单生成四节报告。完成后报告自动随事项保存，并可下载 Markdown。正文更新会把已有报告标为对应上一次提交。再次审阅成功后更新该事项的报告。旧版报告可在侧栏查看和下载。

同一套前端、Node 业务后端和 Agent 资源可用于 Desktop 独立 WebApp，也可在普通浏览器通过 HTTPS 使用。后端用 Desktop 官方 Bridge SDK 发起同步审阅。宿主负责应用会话和 Platform 访问授权，浏览器只调用应用自己的 /api。

## 构建

准备 Node 24、zip / unzip、目标 Desktop 源码和 Platform CLI 0.5.70 或更新的兼容版本。进入本目录执行：

    export DESKTOP_REPO=/absolute/path/to/zenmind-desktop
    export PLATFORM_CLI=/absolute/path/to/agent-platform
    npm test && npm run build

同级 Desktop checkout 和 PATH 内的 Platform CLI 可省略对应变量。构建使用 Desktop 的 Manifest、目录和 ZIP 检查器，以及 Platform CLI 的 check / pack。构建产物如下。

| 文件 | 用途 |
| --- | --- |
| dist/standalone-auditor-1.1.0-desktop.zip | 导入 Desktop 的 WebApp 管理界面，Desktop 宿主启动应用和自己的 Platform。 |
| dist/standalone-auditor-1.1.0-website.zip | 在本地用 Compose 启动独立网站。默认无认证，入口绑定本机。 |
| dist/standalone-auditor-1.1.0-website-sso.zip | 运行下文的 SSO 构建命令生成，用于 HTTPS 网站。 |

Desktop 包的 Agent 固定使用 auditor-model。请在 Desktop 为该应用准备的独立 Platform registry 配置同名模型和 Provider，然后从 Desktop 打开应用。Desktop 和网站实例各自维护业务数据与模型配置。

## 本地网站演示

准备含共享 WebApp Bridge 的 Platform 基础镜像 0.5.70 或兼容版本，以及 agent-platform-auditor-fixture:1.0.0。若本机镜像标签不同，用 WEBAPP_IMAGE 指向已有镜像。演示使用确定性规则模型。

    export AUDITOR_UID="$(id -u)" AUDITOR_GID="$(id -g)"
    export WEBAPP_RUNTIME="$(pwd)/.runtime"
    export WEBAPP_PORT=19382 WEBAPP_PUBLIC_ORIGIN=http://127.0.0.1:19382
    mkdir -p "$WEBAPP_RUNTIME"
    docker compose --profile demo up -d --wait --no-build

用浏览器访问 http://127.0.0.1:19382/，新建事项、载入示例、点击开始审阅。确认报告有“审阅结论、发现、修改建议、验收清单”四节。下载 Markdown，刷新页面确认可回读，再重启 Backend 后复查。新事项和报告写在 webapp-data/review-items.json，旧历史保留在 webapp-data/reports.json。默认按单个业务 Backend 实例部署。

## HTTPS 网站部署

1. 生成网站 SSO 包。这里使用 corp 作为 OIDC 配置引用。

       npm run build -- --sso corp

2. 在部署实例的私有目录中创建 config/auth.json。顶层键为 corp，对象配置 issuer、clientId、按需提供 clientSecret，以及网站的 HTTPS publicOrigin。在身份提供方注册同域的 /__auth/callback。使用实例私有 registries/models/auditor-model.yml 和 registries/providers/ 配置真实模型，可参考源码中的 example 文件。
3. 将 WEBAPP_SOURCE 指向生成的 website-sso.zip，WEBAPP_RUNTIME 指向该部署的持久目录，WEBAPP_PUBLIC_ORIGIN 设为完整 HTTPS 域名（无尾部路径）。执行 docker compose up -d --wait --no-build，省略 demo profile。
4. 在同一台服务器配置 HTTPS 反向代理，代理到 Compose 暴露的 127.0.0.1:19382，保留 Host、请求体和 Origin，读取超时应覆盖审阅请求。用两个 OIDC 用户分别新建事项，核对对方的列表与详情均不可见，再运行真实模型验收。公开访问仅通过 HTTPS 入口。

升级既有实例前备份 WEBAPP_RUNTIME，保留原 Compose 项目名，完整停止各角色后用 WEBAPP_UPDATE=true 重新启动。包升级保留私有配置、聊天及业务数据。测试时选独立项目名和临时运行目录。
