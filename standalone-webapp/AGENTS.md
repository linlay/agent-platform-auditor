# 审阅工作台开发约定

- 业务源码为 frontend/、backend/、platform/ 和 Manifest v2。浏览器只访问本应用同源 /api。网站服从宿主认证与 CSRF 客户端，Desktop 服从宿主本机会话。
- 后端运行在宿主受管 Node 24。智能体调用使用打包时原样引入的官方 Desktop Bridge SDK，以及宿主注入的本机 Bridge 地址和短期授权。浏览器不能选择任意 Agent、模型、工具或 Platform 路由。
- 同源生成 Desktop 安装包和网站包。Desktop 归档使用以 appId 命名的唯一顶层目录，应用资源位于其下的 agents/、skills-center/、connectors-center/。网站归档由 Platform CLI 生成，资源在 platform/ 下。两个归档均不携带运行数据、真实 registry 凭据或第三方运行依赖。
- 网页和业务服务独立于 Platform 进程。容器使用私网隔离角色，仅网站入口发布宿主端口。公开 HTTPS 部署选用 OIDC 包。
- 数据只写宿主提供的 WEBAPP_DATA_DIR。保留旧报告 API 与历史读取。实例目录包含业务数据及私有配置，测试不得写入用户实例。升级包或切换认证应完整停机，再使用 WEBAPP_UPDATE=true 重新准备和启动。
- 在本目录执行 npm test && npm run build。构建使用指定 Desktop 合同和 Platform CLI。容器集成测试使用单独 Compose 项目、临时目录和合成输入。
