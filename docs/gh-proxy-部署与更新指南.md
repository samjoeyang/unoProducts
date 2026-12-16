# gh-proxy 部署与更新指南（Cloudflare Workers）

> 项目：https://github.com/hunshcn/gh-proxy
> 部署日期：2026-12-11
> 域名：`ghp.0net.in`（Cloudflare 账户 samjoeyang@gmail.com，zone `0net.in`）

## 一、当前线上状态

| 项 | 值 |
|---|---|
| Worker 名称 | `gh-proxy` |
| 自定义域名 | `ghp.0net.in`（custom domain，自动 HTTPS） |
| 本地项目目录 | `/Users/samjoeyang/WorkBuddy/2026-12-11-11-59-29/gh-proxy-worker/` |
| 配置文件 | `wrangler.jsonc` |
| 入口文件 | `index.js`（上游原版，PREFIX = `/`） |
| 最近版本 ID | `4dff7e3c-d62d-42a7-b858-8fa6137a8445`（2026-12-11） |
| 验证结果 | 首页 200；代理 raw.githubusercontent.com 文件 200 |

## 二、首次部署完整步骤

### 1. 准备环境

```bash
npx wrangler whoami   # 确认已登录 Cloudflare；未登录则执行 npx wrangler login
```

本机已通过 npx 使用 wrangler，无需全局安装。

### 2. 准备项目文件

```bash
mkdir -p /Users/samjoeyang/WorkBuddy/2026-12-11-11-59-29/gh-proxy-worker
curl -sL "https://cdn.jsdelivr.net/gh/hunshcn/gh-proxy@master/index.js" \
  -o /Users/samjoeyang/WorkBuddy/2026-12-11-11-59-29/gh-proxy-worker/index.js
```

### 3. 写 wrangler.jsonc

```jsonc
{
  "name": "gh-proxy",
  "main": "index.js",
  "compatibility_date": "2026-12-01",
  "routes": [
    { "pattern": "ghp.0net.in", "custom_domain": true }
  ],
}
```

要点：
- `custom_domain: true` 要求 `0net.in` zone 在该 Cloudflare 账户下且 active。
- `index.js` 顶部已硬编码 `ASSET_URL`、`PREFIX = '/'`。根路径域名用默认值即可，**不要**在配置里再用 vars 覆盖，否则会与 const 声明冲突。
- 若改成子路径（如 `ghp.0net.in/gh/*`），必须同时把 `index.js` 的 `PREFIX` 改为 `'/gh/'`（斜杠不能少），路由改为 `ghp.0net.in/gh/*` 且 `custom_domain: false`。

### 4. 部署

```bash
cd /Users/samjoeyang/WorkBuddy/2026-12-11-11-59-29/gh-proxy-worker
npx wrangler deploy
```

输出应包含 `Deployed gh-proxy triggers ... ghp.0net.in (custom domain)`。

### 5. 验证

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://ghp.0net.in/
curl -s -o /dev/null -w "%{http_code}\n" -L \
  "https://ghp.0net.in/https://raw.githubusercontent.com/hunshcn/gh-proxy/master/README.md"
```

两条都返回 200 即正常。首次绑定自定义域名后 DNS/证书可能需要几十秒生效。

## 三、更新方法

### 常规：拉取上游最新代码后重新部署

```bash
cd /Users/samjoeyang/WorkBuddy/2026-12-11-11-59-29/gh-proxy-worker
curl -sL "https://cdn.jsdelivr.net/gh/hunshcn/gh-proxy@master/index.js" -o index.js
npx wrangler deploy
```

### 只改配置

编辑 `wrangler.jsonc` 后同样执行 `npx wrangler deploy`；路由变更随部署一并生效。

### 回滚到旧版本

```bash
npx wrangler deployments list          # 查版本 ID
npx wrangler rollback <version-id>     # 回滚
npx wrangler deploy                    # 注意：之后若再 deploy，会覆盖回滚
```

### 可选：同步修改静态首页

`ASSET_URL` 默认指向 `https://hunshcn.github.io/gh-proxy/`。要自定义首页，直接改 `index.js` 顶部的 `ASSET_URL` 常量，然后重新部署。

## 四、使用方式

在 GitHub URL 前加前缀 `https://ghp.0net.in/`：

```bash
# Release / archive / 分支或 commit 文件
https://ghp.0net.in/https://github.com/owner/repo/releases/download/v1.0/file.zip
https://ghp.0net.in/https://github.com/owner/repo/archive/master.zip

# raw / gist 文件
https://ghp.0net.in/https://raw.githubusercontent.com/owner/repo/main/file.txt

# clone
git clone https://ghp.0net.in/https://github.com/owner/repo

# 私有仓库
git clone https://user:TOKEN@ghp.0net.in/https://github.com/owner/repo
```

已知不支持：`api.github.com` 各形式、`github.com/owner/repo/releases` 列表页（均返回 404），这两类必须直连。

## 五、配额与排错

- 免费版：每天 10 万次请求，每分钟 1000 次限制。用量在 Cloudflare Dashboard → Workers → `gh-proxy` 查看。
- 日志实时查看：`npx wrangler tail gh-proxy`。
- macOS 12.6 下 wrangler 会提示 "Unsupported macOS version"，不影响实际部署。
- 大文件经代理可能比直连慢，必要时可绕过代理直连。
- 后续如把项目迁出当前工作区，拷贝 `index.js` + `wrangler.jsonc` 两个文件即可重新部署。
