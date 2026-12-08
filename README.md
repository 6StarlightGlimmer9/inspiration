# 和平精英 · 热点话题分析

一个面向内容创作者的公开热点共创库：粘贴任意平台的热点视频链接，AI 会读取链接页面信息，产出热点话题、热度估值和内容创作方向，帮助团队为和平精英短视频选题提供灵感。所有热点由访问者手动上传，无需登录。

## 核心能力

- **AI 灵感分析**：点击「AI 分析视频链接」后，服务端先抓取页面标题、描述、关键词和可见互动数据，再调用模型。AI 只填写三个字段：热点话题、热度、内容简述/方向拆解；其他字段由用户确认或根据链接本地识别。
- **通用视频分析**：不限制上传内容必须来自和平精英；AI 只分析视频本身，不负责生成与和平精英的结合方案。
- **热度估算**：优先根据播放量换算，缺失时综合点赞、收藏、分享、评论等数据估算，输出 `1800w` 这样的具体数字；页面未公开数据时给出保守估值。
- **方向与拆解**：`contentBrief` 使用「核心创作思路 + 多方向建议」结构（方向一到方向四），不附加参考视频链接。
- **公开共创**：任何访问者都可以上传、编辑、删除热点；来源平台根据链接自动识别。
- **内容管理**：按日期分组展示，支持内容类型筛选、搜索、日期筛选，以及当天内的上移/下移排序。
- **五星推荐**：上传或编辑时可设置 1-5 星推荐程度；卡片显示星级，顶部和「五星推荐」标签页统计五星热点，导出中也会带上推荐星级。
- **完整导出**：「导出全量」生成 ZIP 包，内含 `hotspot-topics.json`、`hotspot-topics.csv` 和 `images/` 目录中的真实图片文件，上传的 WebP 会作为独立文件导出，而不是只有 data URL 代码；「导出 CSV」仍生成可直接在表格软件打开的 CSV。日期分组也提供 ZIP 与 CSV 两种导出。
- **图片支持**：支持多张图片上传、拖拽、粘贴、压缩为 WebP、点击大图预览；编辑热点时可保留、移除或追加图片。
- **云端存储**：热点数据保存在 WorkBuddy 云数据库 `public.hotspot_topics`，图片随记录以 data URL 或 http/https 地址存储。

## 页面结构

- 顶部：站点标题、热点总数、覆盖天数、五星推荐数、抖音/快手/小红书/B站/微信视频号分项统计和最近更新时间。
- 工具栏：全部/最新/五星推荐切换、关键词搜索、日期筛选、导出全量 ZIP、导出 CSV、上传热点。
- 内容类型：搞笑、整活、攻略、教程、测评、实况、资讯、剧情、剪辑、灵感、其他。
- 日期分组：每组可导出当日全量 ZIP 或 CSV 报告，也可删除当天全部热点。
- 热点卡片：话题标题、日期、来源色条与内容类型标签、热度、方向拆解、参考链接、图片，以及打开链接、编辑、上移/下移、删除操作。

## 本地运行

```bash
npm start
# 或
node server.js
```

默认监听 `3000` 端口，访问 `http://localhost:3000`。可通过 `PORT` 覆盖，例如：

```bash
PORT=3100 node server.js
```

`server.js` 同时承担静态资源托管、`/api/link-context` 页面信息抓取和 `/api/ai` AI 代理。

## AI 配置

AI 密钥只在服务端使用，不进入浏览器代码。需要在运行环境中配置：

| 变量 | 是否必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `AI_API_KEY` | 是 | 无 | tokenlink 接口的 Bearer 密钥 |
| `AI_API_URL` | 否 | `https://tokenlink.woa.com/openapi/v1/chat/completions` | chat/completions 完整地址 |
| `AI_MODEL` | 否 | `hy4` | 模型名称 |
| `PORT` | 否 | `3000` | 服务监听端口 |

PowerShell 示例：

```powershell
$env:AI_API_KEY = '你的密钥'
$env:AI_MODEL = 'hy4'
npm start
```

Bash 示例：

```bash
AI_API_KEY=你的密钥 AI_MODEL=hy4 npm start
```

注意事项：

- 不要把密钥写进 `public/`、提交到仓库或发给他人；泄露后应及时轮换。
- 修改环境变量后需要重启服务；在 WorkBuddy 上需要重新部署。
- 前端只请求本站 `/api/ai`，不会拿到密钥。

## 服务端接口

### `POST /api/ai`

请求体：

```json
{
  "system": "系统提示词",
  "user": "用户提示词"
}
```

响应体：

```json
{
  "content": "模型返回的文本"
}
```

服务端自动附加 `Authorization: Bearer $AI_API_KEY`，并以 `stream: false` 调用上游接口。

### `GET /api/link-context?url=公开链接`

服务端会跟随短链跳转，并针对 B站、抖音、快手、小红书和微信视频号尝试桌面页、移动页或分享页，读取公开页面的标题、描述、关键词，以及可见的播放、点赞、收藏、分享、评论、弹幕等数据，作为“页面可见信息”传给 AI。解析时会过滤站点通用文案；若页面需要登录、已失效或未公开内容数据，则返回 `fetched: false`，AI 只会做谨慎草案，不会编造互动数据。私有地址和本地地址会被拒绝。

## WorkBuddy 云数据库

数据表为 `public.hotspot_topics`。读取仍由 `public/cloud-adapter.js` 通过云 SDK 完成；发布、编辑、删除和当天排序已统一改为请求本站服务端代理：

- `POST /api/topics`：发布
- `PATCH /api/topics`：编辑
- `DELETE /api/topics`：删除单条或指定日期全部
- `POST /api/topics/move`：同日上移/下移

服务端会校验必填项、字段长度、来源/内容形式白名单、日期格式、http/https 链接与图片地址，并按标签白名单过滤非法标签，同时按 IP 限流。浏览器端不再直接调用 `INSERT / UPDATE / DELETE`；读取还需要匿名角色的 `SELECT` 权限。若写入失败，请先确认本服务已部署且 `/api/topics*` 可访问，再检查服务端 `CLOUD_ACCESS_KEY` 与云端权限。

五星推荐使用 `recommendation_rating`（1-5）字段；历史数据中的 `priority_rank`、`priority_reason` 会读取、在编辑保存时保留，并同时输出到 JSON/ZIP 与 CSV。若云端表还没有这些列，请先在 WorkBuddy 控制台补建对应字段。

## 主要文件

- `server.js`：静态托管、`/config.js` 云端配置下发、页面信息抓取、AI 代理与热点写代理。
- `public/index.html`：页面结构与上传表单。
- `public/app.js`：交互逻辑、卡片渲染、筛选、导出、编辑与排序。
- `public/style.css`：视觉样式与响应式布局。
- `public/cloud-adapter.js`：热点读取适配器、AI 提示词与调用；写入通过 `/api/topics*`。
- `public/workbuddy-cloud-sdk.js`：本站同源托管的 WorkBuddy 云 SDK，避免外部 CDN 阻塞。
- `public/data.js`：静态回退数据，正式数据来自云数据库。

## 线上部署（WorkBuddy）

本站通过 WorkBuddy「发布应用」部署为单端口 HTTP 服务（Node.js，`server.js` 监听 `PORT`）。

### 当前生效部署（2026-12-08 重建）

- 部署目录：`D:/glimhan/hottop`（含 `server.js`、`package.json`、`public/`）。
- 应用 ID：`wbapp_Z6t0ABjvXEgAfpJforjdXD`（本次从新目录发布时生成）。
- 分享链接（当前域名）：

```
https://hottop.app-tencent.workbuddy.host/?sharecode=CBGP2NH6UP
```

> 域名说明：2026-12-08 曾短暂使用 `peacekeeper-hotspots-31821.app-tencent.workbuddy.host`，该沙盒实例停止后重新部署，域名变为 `hottop.app-tencent.workbuddy.host`。`sharecode` 不变。请以本链接为准。

可在「设置—数据管理—应用」中管理该应用。

### 为什么换了目录和新链接

原先的主应用 `wbapp_j24ibIZXfDkUMd5XJGg2P2`（对应目录 `D:/glimhan/inspiration`）被删除后，发布工具把该目录锁定到已删除的应用，无法再原地发布。目录与应用、分享链接的映射由服务端按目录路径记录，删除本地 `.genie` / `applications.yaml` 记录文件也无法解除（实际这些文件在当前目录本就不存在）。因此按官方恢复流程，把源码复制到新目录 `D:/glimhan/hottop` 后重新发布——**换目录必然生成新应用和新分享链接**，旧的 `13944` 链接无法沿用。

`D:/glimhan/inspiration` 现仅作源码备份，不要从该目录发布（会失败）。

### 云服务（2026-12-08 已重新激活）

新应用 `wbapp_Z6t0ABjvXEgAfpJforjdXD` 的云服务已激活并接入，站点可真正读写云数据库（不再走内置演示数据）：

- 云端配置已收口到服务端：页面先加载 `/config.js`，由 `server.js` 下发 `cloudEndpoint`、前端公钥 `publishableKey` 和图片类型白名单；`public/cloud-adapter.js` 不再硬编码这些值。配置来自环境变量 `CLOUD_ENDPOINT`、`CLOUD_PUBLISHABLE_KEY`；**换应用或换域名时只需改服务端这两个变量并重启，不要再改前端文件。**
- 云数据库 `public.hotspot_topics` 仍按 17 列建表：`id` 主键 TEXT，其余为 `topic_name`/`source`/`note_format`/`date`/`heat`/`tags_json`/`recommendation_rating`/`priority_rank`/`priority_reason`/`content_brief`/`adaptation`/`video_url`/`ref_links_json`/`images_json`/`created_at`/`updated_at`，并开启 RLS（当前匿名策略见下一条）。
- 写入已收口到 `server.js` 的 `/api/topics*`：前端只发经过表单校验的 payload，服务端再做字段白名单、长度、枚举、日期、URL 协议和限流校验后，用 `CLOUD_ACCESS_KEY` 代理调用云端 REST。未设置时它回退到 `CLOUD_PUBLISHABLE_KEY`，生产环境应显式配置服务端专用凭据。已通过 POST/PATCH/move/DELETE 往返验证并清理临时记录。
- 注意：云端 RLS 目前仍对 `anon` / `authenticated` 开放 `SELECT / INSERT / UPDATE / DELETE`（策略 `hotspot_read_all` / `hotspot_insert_all` / `hotspot_update_all` / `hotspot_delete_all`，均为 `USING(true)` / `WITH CHECK(true)`）。服务端代理只收口了本站前端入口，并未撤销公钥直连 REST 的能力。若正式对外，应在 WorkBuddy 控制台收紧匿名写权限，仅保留服务端可用凭据的写入路径。
- `index.html` 本地资源引用版本号已升到 `?v=20261208i` 强制绕过缓存（改 JS 后务必再升版本号，否则浏览器/手机会用旧脚本，可能表现为加载异常）。
- **云 SDK 已改为本站同源托管**：`public/workbuddy-cloud-sdk.js`（71KB，取自 `@tencent-ai/workbuddy-cloud-sdk@dev` 的 IIFE 全局构建），`index.html` 从 `/workbuddy-cloud-sdk.js?v=...` 同步加载。原因是此前同步加载 jsdelivr CDN，国内手机网络下该 CDN 常超时，会阻塞后续所有 JS 导致白屏/一直转圈；同源托管后不再依赖外部 CDN。（analytics 脚本仍是 async 的 jsdelivr 引用，不阻塞渲染，保留。）
- **旧应用云数据库的数据不会自动迁移**，新库初始为空；如需恢复历史热点，用旧应用的「导出全量」ZIP 导入。

### 重新部署步骤

1. 在生效目录 `D:/glimhan/hottop` 修改源码（改完可同步回 `D:/glimhan/inspiration` 留档）。
2. 改过前端 JS/CSS 时，给 `index.html` 里的资源引用换新查询版本号强制绕过缓存；`server.js` 对非 HTML 静态资源使用长缓存，靠版本号更新，HTML 本身为 `no-cache`。
3. 用「发布应用」从 `D:/glimhan/hottop` 发布；不要从 `D:/glimhan/inspiration` 发布。

### 常见故障

- **打开显示「链接已失效」/ 手机电脑都加载不出来**：部署沙盒实例被停止或回收了（长时间无访问后可能发生），不是代码问题。从 `D:/glimhan/hottop` 用同一 `appId` 重新发布即可恢复；注意重新发布后域名可能变化（如从 `peacekeeper-hotspots-31821` 变为 `hottop`），此时须重新取 `publicConfig` 更新服务端的 `CLOUD_ENDPOINT` / `CLOUD_PUBLISHABLE_KEY` 环境变量，并升资源版本号，再发一次。
- **手机白屏 / 一直转圈（电脑正常）**：多为外部 CDN 同步脚本在手机网络下超时阻塞。现已把云 SDK 改为同源 `public/workbuddy-cloud-sdk.js`，此问题应从根源消除。若仍出现，确认手机拿到的是最新版本（升资源版本号、清缓存或换无痕窗口）。
- **手机能开首页但数据加载不出来 / 提示「云服务暂不可用，已加载内置演示数据」**：① 浏览器缓存了旧版 `cloud-adapter.js`，升资源版本号（如 `?v=20261208i`）并强制刷新（手机清缓存或换无痕窗口）；② 确认 `/config.js` 能正常返回，`CLOUD_ENDPOINT` / `CLOUD_PUBLISHABLE_KEY` 与当前应用匹配；③ 若仍失败，用 WorkBuddy 云服务的 inspect 确认应用状态，再用管理端 SQL 确认 `hotspot_topics` 表与 RLS 策略存在。
- **AI 分析报错**：`server.js` 只从环境变量 `AI_API_KEY` 读取密钥；部署前必须配置该变量，否则 `/api/ai` 会返回未配置提示。前端只请求本站 `/api/ai`，不接触密钥。
