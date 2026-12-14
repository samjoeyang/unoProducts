# WEB 缓存投毒无害化探测报告

- **目标**: http://www.lvshiplus.com
- **时间**: 2026-12-14 12:48:55
- **测试值**: wcp-test.example.com（无害域名）/ wcp-redir.example.com（重定向测试）
- **总体风险**: 中

## 1. 缓存环境前提

| 检查项 | 结果 | 说明 |
|---|---|---|
| soft-404 基线 | `404|4547|ef1341143a96db65ce41fc5133b7bef8` | 状态码\|响应体大小\|正文MD5 |
| 公共缓存 | ⚠️ 开启 | `Cache-Control: max-age=17` |
| Vary 空值片段 | ⚠️ 存在（缓存键异常） | `Vary: , Accept-Language, Cookie;Vary: Session` |

## 2. 请求头反射探测

| 请求头 | 结果 |
|---|---|
| `X-Forwarded-Host` | ✅ 无反射 |
| `X-Host` | ✅ 无反射 |
| `X-Original-URL` | ✅ 无反射 |
| `X-Rewrite-URL` | ✅ 无反射 |
| `X-Forwarded-Proto` | ✅ 无反射 |
| `X-Forwarded-Port` | ✅ 无反射 |
| `X-Forwarded-Scheme` | ✅ 无反射 |
| `X-Original-Host` | ✅ 无反射 |
| `X-Forwarded-Server` | ✅ 无反射 |
| `X-HTTP-Host-Override` | ✅ 无反射 |

## 3. 重定向投毒面

- 结果: **relative (/news → /news/)**
- 说明: `Location` 为绝对 URL 且受伪造 Host 控制时为高危；相对路径不受影响。

## 4. 缓存污染确认

- 二次请求残留测试值次数: **0**（>0 表示确认可投毒；max-age 内自愈）

## 5. 修复建议（若存在命中）

1. 反向代理层忽略/清洗 `X-Forwarded-*`、`X-Original-*` 等不可信头（nginx: 不将其传入 upstream，或 `proxy_set_header` 显式覆盖）；
2. 应用层禁止用这些头构造绝对 URL（Django: 谨慎使用 `SECURE_PROXY_SSL_HEADER`，使用相对路径重定向）；
3. 规范缓存键：将反射进响应的头加入缓存键（Vary），或对携带这些头的请求 `proxy_cache_bypass` + `proxy_no_cache`；
4. 修复 `Vary` 空值片段等缓存配置异常。

> 本报告为无害化探测结果，不构成完整渗透测试。确认可利用后建议由安全团队复核。
