# 和平精英 · 多平台热点内容分析

一个面向所有访问者开放的和平精英多平台热点共创库，覆盖抖音、快手、小红书、B站、微信视频号。热点全部由人工上传，支持文字、图片和视频链接，无需登录即可发布。

## 主要功能

- 多平台来源：上传时可选择抖音、快手、小红书、B站或微信视频号；首页统计、标签、筛选、手机版和 CSV 导出均按平台区分。
- 公开上传：任何访问者都可以手动新增热点。
- 删除管理：卡片链接旁可删除单条热点，日期栏可一键删除当天全部热点，操作前会二次确认。
- AI 分析：粘贴视频链接后，点击「AI 分析视频链接」自动填写整张表单。
- 图片上传：支持 JPG / PNG / WEBP / GIF，多张上传，单张最大 10 MB；支持点击选择、拖拽和 Ctrl / ⌘ + V 粘贴截图。
- 自动缩略图：上传时自动生成 WebP 缩略图，首页卡片加载缩略图，点击查看原图。
- 视频链接：支持填写视频链接并在卡片上直接观看，已取消视频文件上传。
- 内容展示：按日期分组，支持来源平台筛选、内容类型筛选、搜索和 CSV 导出。
- 视觉主题：橙金配色，适配桌面端与移动端。
- 手机版：提供独立的 `/mobile.html` 轻量展示页，桌面工具栏可一键切换。

## 技术架构

- 前端：静态页面，位于 `public/`。
- API：Cloudflare Pages Functions，位于 `functions/`。
- 数据库：Cloudflare D1，保存热点文字、链接，以及图片的 base64 分片数据。
- 媒体存储：图片与原图缩略图分片写入 D1，不依赖 R2；单文件上限 10 MB。
- AI：通过服务端代理调用 `hy4` 模型，密钥不暴露到前端。

## 目录结构

```text
├── public/                  # 静态前端
│   ├── index.html
│   ├── mobile.html          # 手机版轻量展示页
│   ├── app.js
│   ├── data.js              # 静态回退数据，当前为空
│   ├── style.css
│   ├── favicon.svg
│   └── manifest.webmanifest
├── functions/api/           # Pages Functions
│   ├── ai.js                # AI 视频链接分析
│   ├── topics/              # 热点读取与发布
│   ├── images/              # 图片上传与读取
│   └── videos/              # 视频上传与读取
├── migrations/
│   └── 0001_init.sql        # D1 表结构
├── media-store.js           # D1 媒体分片存储工具
├── .dev.vars                # 本地 AI 密钥，已忽略提交
└── wrangler.toml            # Cloudflare 配置
```

## 本地开发

需要使用 Wrangler 启动本地开发服务，纯静态预览服务无法提供 API：

```bash
npx wrangler pages dev public
```

本地 AI 密钥写在 `.dev.vars`：

```text
AI_API_KEY=你的密钥
```

该文件已加入 `.gitignore`，不会被提交到仓库。

## 部署到 Cloudflare Pages

1. 确认 `wrangler.toml` 中的 D1 `database_id` 与你的数据库一致。如需新建 D1：

```bash
npx wrangler d1 create peacekeeper-hotspots
```

2. 应用数据库迁移，会创建 `topics`、`media_files`、`media_chunks` 三张表：

```bash
npx wrangler d1 migrations apply DB --remote
```

3. 配置线上 AI 密钥。

```bash
npx wrangler pages secret put AI_API_KEY --project-name=peacekeeper-hotspots
```

4. 部署站点。

```bash
npx wrangler pages deploy public --project-name=peacekeeper-hotspots
```

## API 接口

- `GET /api/topics`：读取全部热点。
- `POST /api/topics`：发布新热点，`source` 取值为 `douyin`、`kuaishou`、`xiaohongshu`、`bilibili`、`wechat_channels`。旧数据中的 `hot`、`video` 会兼容映射到 `douyin`。
- `DELETE /api/topics`：删除热点，JSON 体传 `{ "id": "热点ID" }` 删除单条，或传 `{ "date": "YYYY-MM-DD" }` 删除当天全部；同时清理对应图片。
- `POST /api/images`：上传图片到 D1，并自动生成缩略图。
- `GET /api/images/:key`：读取图片或缩略图。
- `POST /api/videos`：已关闭，返回 410，请改用视频链接。
- `GET /api/videos/:key`：读取历史视频数据，支持 Range 请求。
- `POST /api/ai`：根据视频链接分析并生成表单内容。

## 说明

当前站点没有登录和权限控制，任何人都可以上传内容。如果用于公开生产环境，建议后续增加审核、频率限制和内容安全策略。

媒体文件保存在 D1 中，单文件上限 10 MB；图片会自动生成缩略图用于列表展示。视频文件上传已取消，视频链接仍可正常使用。
