# GitHub OAuth 登录同步配置指南

本功能在**完全兼容原有 PAT Token 和现有 Gist 数据**的前提下，新增「使用 GitHub 登录并同步」入口：

- **可访问 Vercel 的用户**：点击「使用 GitHub 登录并同步」即可一键授权，通过仓库自带的 Vercel 接口 `/api/github-oauth` 换取 Token。
- **无法访问 Vercel 的用户**：继续通过下方的 Personal Access Token 手动连接入口直连 GitHub，无需经过 Vercel。
- **数据完全互通**：同一 GitHub 账号会自动查找并复用原有的 `work-ledger-data.json` 私有 Gist，不影响历史记录。

## 1. 创建或复用 GitHub OAuth App

1. 打开 [GitHub Developer Settings → OAuth Apps](https://github.com/settings/developers)。
2. 点击 **New OAuth App**（若此前已为 `https://exfeitu.github.io/WorkLedger/` 创建过可直接复用）：
   - **Application name**：`WorkLedger`
   - **Homepage URL**：`https://exfeitu.github.io/WorkLedger/`
   - **Authorization callback URL**：`https://exfeitu.github.io/WorkLedger/`
3. 记录 **Client ID**，并点击 **Generate a new client secret** 保存 **Client Secret**。

## 2. 在 Vercel 项目配置服务端环境变量

仓库根目录自带 `api/github-oauth.js`（Vercel 自动部署为 Serverless 接口，GitHub Pages 静态构建会忽略它）。

在 Vercel 项目的 **Settings → Environment Variables** 添加：
- `GITHUB_OAUTH_CLIENT_ID` = 你的 Client ID
- `GITHUB_OAUTH_CLIENT_SECRET` = 你的 Client Secret
- `ALLOWED_ORIGINS`（可选）= 默认已允许 `https://exfeitu.github.io` 与 `http://localhost:3536`；如需额外允许其他域名，用英文逗号分隔

同时在 Vercel 也加上以下两个前端构建变量（与第 3 步相同），然后 Redeploy 一次即可。

## 3. 在 GitHub 仓库配置前端构建变量

打开仓库的 **Settings → Secrets and variables → Actions → Variables**，添加两个 **Repository variables**：

```bash
NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID=你的_Client_ID
NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL=https://workledger-web.vercel.app/api/github-oauth
```

保存后在 GitHub **Actions** 中重跑一次 **Deploy to GitHub Pages** 即可生效。
