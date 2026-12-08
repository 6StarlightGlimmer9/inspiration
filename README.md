# 和平精英 · 热点话题分析

一个面向内容创作者的公开热点共创库：粘贴任意平台的热点视频链接，AI 会读取链接页面信息，产出热点话题、热度估值和内容创作方向，帮助团队为和平精英短视频选题提供灵感。所有热点由访问者手动上传，无需登录。

## 核心能力

- **AI 灵感分析**：点击「AI 分析视频链接」后，服务端先抓取页面标题、描述、关键词和可见互动数据，再调用模型。AI 只填写三个字段：热点话题、热度、内容简述/方向拆解；其他字段由用户确认或根据链接本地识别。
- **通用视频分析**：不限制上传内容必须来自和平精英；AI 只分析视频本身，不负责生成与和平精英的结合方案。
- **热度估算**：优先根据播放量换算，缺失时综合点赞、收藏、分享、评论等数据估算，输出 `1800w` 这样的具体数字；页面未公开数据时给出保守估值。
- **方向与拆解**：`contentBrief` 使用「核心创作思路 + 多方向建议」结构，包含 `视频内容`、`亮点拆解`、`可复用点`，不附加参考视频链接。
- **公开共创**：任何访问者都可以上传、编辑、删除热点；来源平台根据链接自动识别。
- **内容管理**：按日期分组展示，支持内容类型筛选、搜索、日期筛选，以及当天内的上移/下移排序。
- **五星推荐**：上传或编辑时可设置 1-5 星推荐程度；卡片显示星级，顶部和「五星推荐」标签页统计五星热点，导出中也会带上推荐星级。
- **完整导出**：「导出全量」生成 ZIP 包，内含 `hotspot-topics.json`、`hotspot-topics.csv` 和 `images/` 目录中的真实图片文件，上传的 WebP 会作为独立文件导出，而不是只有 data URL 代码；「导出 CSV」仍生成可直接在表格软件打开的 CSV。日期分组也提供 ZIP 与 CSV 两种导出。
- **图片支持**：支持多张图片上传、拖拽、粘贴、压缩为 WebP、点击大图预览；编辑热点时可保留、移除或追加图片。
- **云端存储**：热点数据保存在 WorkBuddy 云数据库 `public.hotspot_topics`，图片随记录以 data URL 存储。

## 页面结构

- 顶部：站点标题、热点总数、覆盖天数、五星推荐数、抖音/快手/小红书/B站/微信视频号分项统计和最近更新时间。
- 工具栏：全部/最新/五星推荐切换、关键词搜索、日期筛选、导出全量 ZIP、导出 CSV、上传热点。
- 内容类型：搞笑、整活、攻略、教程、测评、实况、资讯、剧情、剪辑、灵感、其他。
- 日期分组：每组可导出当日全量 ZIP 或 CSV 报告，也可删除当天全部热点。
- 热点卡片：话题标题、日期、来源与类型标签、热度、方向拆解、参考链接、图片，以及打开链接、编辑、上移/下移、删除操作。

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

服务端读取公开页面的标题、描述、关键词，以及可见的播放、点赞、收藏、分享、评论、弹幕等数据，作为“页面可见信息”传给 AI。私有地址和本地地址会被拒绝。互动数据是否可得取决于目标页面是否在 HTML 中公开这些信息。

## WorkBuddy 云数据库

适配器位于 `public/cloud-adapter.js`，数据表为 `public.hotspot_topics`。当前功能需要匿名角色具备以下权限：

- `SELECT`：读取热点
- `INSERT`：发布热点
- `UPDATE`：编辑热点、当天排序
- `DELETE`：删除单条或当天全部

如果编辑或上移/下移失败，请先在 WorkBuddy 控制台检查 `UPDATE` 策略。

五星推荐使用 `recommendation_rating`（1-5）字段；历史数据中的 `priority_rank`、`priority_reason` 也会读取并导出。若云端表还没有这些列，请先在 WorkBuddy 控制台补建对应字段。

## 主要文件

- `server.js`：静态托管、页面信息抓取、AI 服务端代理。
- `public/index.html`：页面结构与上传表单。
- `public/app.js`：交互逻辑、卡片渲染、筛选、导出、编辑与排序。
- `public/style.css`：视觉样式与响应式布局。
- `public/cloud-adapter.js`：WorkBuddy 云数据库适配器，以及 AI 提示词与调用。
- `public/data.js`：静态回退数据，正式数据来自云数据库。

## 线上部署（WorkBuddy）

本站已通过 WorkBuddy「发布应用」部署为单端口 HTTP 服务，分享链接：

```
https://peacekeeper-hotspots-39787.app-tencent.workbuddy.host/?sharecode=MU6AY6CZZW
```

可在「设置—数据管理—应用」中管理该应用。

### 云环境说明

- 应用 ID：`wbapp_MzfwC49EAreX2a6fubF1Fw`。发布与云服务必须使用同一个应用 ID，域名与云服务的 Origin 是精确匹配的，换成新应用会导致云服务鉴权失败。
- 云服务已开通，数据面 endpoint 为 `https://peacekeeper-hotspots-39787.app-tencent.workbuddy.host`，publishableKey 写在 `public/cloud-adapter.js` 的 `CFG` 中（前端公钥，本身无权限）。
- 数据表 `public.hotspot_topics` 已建好，字段与 `topicToRow()` 一一对应，并开启 RLS。因本站是无需登录的公开共创库，`anon` 与 `authenticated` 角色均授予 `SELECT / INSERT / UPDATE / DELETE` 四条宽松策略（策略名 `hotspot_read_all` / `hotspot_insert_all` / `hotspot_update_all` / `hotspot_delete_all`）。
- 旧应用被删除后，其云数据库数据无法自动迁移到新应用；如需恢复历史热点，请用旧的「导出全量」ZIP 备份导入。

### 重新部署步骤

1. 把 `public/` 下的改动文件同步到部署目录 `D:/glimhan/peacekeeper-hotspots-new`。
2. 若改过前端 JS/CSS，给 `index.html` 里的资源引用换一个新的查询版本号（如 `?v=20261208c`），强制浏览器绕过缓存；`server.js` 已把静态资源 `Cache-Control` 设为 `no-cache`，避免旧配置被浏览器缓存导致「改了没生效」。
3. 用「发布应用」从部署目录重新发布，并指定 `appId = wbapp_MzfwC49EAreX2a6fubF1Fw`，分享链接保持不变。

### 常见故障

- **提示「云服务暂不可用，已加载内置演示数据」**：通常是浏览器缓存了旧版 `cloud-adapter.js`（内含已失效的 publishableKey）。换资源版本号并强制刷新（Ctrl+F5）即可。若仍失败，先用 WorkBuddy 云服务的 inspect 确认应用状态，再用管理端 SQL 确认 `hotspot_topics` 表与 RLS 策略存在。
- **AI 分析报错**：`server.js` 内置了 tokenlink 的默认密钥作为兜底；如需用自己的密钥，配置 `AI_API_KEY` 后重新部署。前端只请求本站 `/api/ai`，不接触密钥。
