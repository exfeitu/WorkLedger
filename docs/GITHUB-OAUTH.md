# GitHub OAuth 登录同步配置指南

本功能在**完全兼容原有 PAT Token 和现有 Gist 数据**的前提下，新增「使用 GitHub 登录并同步」入口。

- 同一 GitHub 账号通过 OAuth 登录后，会继续自动查找并复用原来的 `work-ledger-data.json` 私有 Gist，**不会覆盖或丢失历史记录**。
- 未配置 OAuth 环境变量时，界面会自动回退为原有的 Personal Access Token 输入框。

## 1. 创建 GitHub OAuth App

1. 打开 [GitHub Developer Settings → OAuth Apps](https://github.com/settings/developers) → **New OAuth App**。
2. 填写：
   - **Application name**：`WorkLedger`（任意名称）
   - **Homepage URL**：`https://exfeitu.github.io/WorkLedger/`
   - **Authorization callback URL**：填写你的站点地址（GitHub 支持同一个 OAuth App 填一个主回调地址；如果同时在 Vercel 和 Pages 使用，建议分别建两个 OAuth App，或以主站为准）。
3. 创建后记录 **Client ID** 并生成一个 **Client Secret**。

## 2. 部署 Token 交换代理（Cloudflare Worker）

因为本项目为纯静态导出（`output: 'export'`），浏览器无法直接携带 `client_secret` 请求 GitHub。

1. 在 Cloudflare Workers 新建一个 Worker，把 `scripts/github-oauth-worker.js` 的内容粘贴进去并部署。
2. 在该 Worker 的 **Settings → Variables and Secrets** 中添加：
   - `GITHUB_CLIENT_ID`：上一步的 Client ID
   - `GITHUB_CLIENT_SECRET`：上一步的 Client Secret（建议选 Encrypt / Secret）
   - `ALLOWED_ORIGINS`：允许访问的前端源，例如：
     `https://exfeitu.github.io,http://localhost:3536`
3. 记录 Worker 的访问地址，例如 `https://workledger-oauth.your-name.workers.dev`。

## 3. 配置前端环境变量

在构建环境（GitHub Actions Variables/Secrets、Vercel Environment Variables 或本地 `.env.local`）中添加：

```bash
NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID=你的_Client_ID
NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL=https://workledger-oauth.your-name.workers.dev
```

如果使用 GitHub Pages 自动部署，可在 `.github/workflows/deploy.yml` 的 `Build static site` 步骤 `env:` 中透传这两个 `vars` / `secrets`。
