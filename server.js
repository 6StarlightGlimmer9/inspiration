'use strict';

/**
 * 和平精英 · 热点话题分析 —— 静态托管与 AI 代理服务
 *
 * 数据与图片使用 WorkBuddy 云服务，AI 由本服务服务端代理：
 *  - 数据库：public.hotspot_topics（cloud.database，前端 SDK 直连）
 *  - AI：POST /api/ai 代理 tokenlink chat/completions，密钥只从环境变量读取
 *  - 页面上下文：GET /api/link-context 抓取公开页面标题/描述
 * 本服务负责静态托管与上述两个轻量接口。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const AI_API_URL = process.env.AI_API_URL || 'https://tokenlink.woa.com/openapi/v1/chat/completions';
const AI_MODEL = process.env.AI_MODEL || 'hy4';
const AI_API_KEY = process.env.AI_API_KEY || 'sk-30cc3494ce6c396a550b19bff3cf5f87d3670a27aea77972e47d8d42d7855360';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res) {
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch (error) {
    res.writeHead(400);
    return res.end('Bad Request');
  }

  let rel = pathname;
  try {
    rel = decodeURIComponent(rel);
  } catch (error) {
    rel = pathname;
  }
  if (rel === '/' || rel === '') rel = '/index.html';

  const normalized = path.normalize(rel).replace(/^([/\\]|\.\.[/\\])+/, '');
  const file = path.join(PUBLIC_DIR, normalized);
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    // 未知路径回退到首页，便于单页访问
    const fallback = path.join(PUBLIC_DIR, 'index.html');
    if (!fs.existsSync(fallback)) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    return fs.createReadStream(fallback).pipe(res);
  }

  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(file).pipe(res);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes) {
  const limit = maxBytes || 1024 * 1024;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new Error('请求体过大'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', (error) => {
      if (!failed) {
        failed = true;
        reject(error);
      }
    });
  });
}

function extractAiContent(payload) {
  const choices = payload && Array.isArray(payload.choices) ? payload.choices : [];
  for (const choice of choices) {
    const message = (choice && (choice.message || choice.delta)) || {};
    if (typeof message.content === 'string' && message.content.trim()) return message.content;
  }
  return payload && typeof payload.content === 'string' ? payload.content : '';
}

async function handleAi(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: '方法不允许' });
  }
  if (!AI_API_KEY) {
    return sendJson(res, 500, { error: '服务端未配置 AI_API_KEY，请在部署环境设置后重启服务' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    return sendJson(res, 400, { error: error.message || '请求体解析失败' });
  }

  let messages = [];
  if (Array.isArray(body.messages)) {
    messages = body.messages
      .filter((item) => item && ['system', 'user', 'assistant'].includes(item.role)
        && typeof item.content === 'string' && item.content.trim())
      .map((item) => ({ role: item.role, content: item.content.slice(0, 20000) }));
  } else {
    if (typeof body.system === 'string' && body.system.trim()) {
      messages.push({ role: 'system', content: body.system.slice(0, 20000) });
    }
    if (typeof body.user === 'string' && body.user.trim()) {
      messages.push({ role: 'user', content: body.user.slice(0, 20000) });
    }
  }
  if (!messages.length) {
    return sendJson(res, 400, { error: '缺少有效的 AI 提问内容' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const upstream = await fetch(AI_API_URL, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + AI_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: AI_MODEL, messages: messages, stream: false }),
      signal: controller.signal,
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      let detail = '';
      try {
        const parsed = JSON.parse(text);
        detail = parsed && parsed.error && parsed.error.message ? String(parsed.error.message) : '';
      } catch (error) {
        detail = String(text || '').slice(0, 200);
      }
      return sendJson(res, 502, {
        error: 'AI 上游请求失败（HTTP ' + upstream.status + '）' + (detail ? '：' + detail : ''),
      });
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      return sendJson(res, 502, { error: 'AI 上游返回内容不是合法 JSON' });
    }
    const content = extractAiContent(payload);
    if (!content.trim()) {
      return sendJson(res, 502, { error: 'AI 上游未返回可用内容' });
    }
    return sendJson(res, 200, { content: content });
  } catch (error) {
    const aborted = error && error.name === 'AbortError';
    return sendJson(res, 502, {
      error: aborted ? 'AI 请求超时，请稍后重试' : 'AI 请求失败：' + (error && error.message ? error.message : '未知错误'),
    });
  } finally {
    clearTimeout(timeout);
  }
}

const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const REDIRECT_CODES = [301, 302, 303, 307, 308];
const GENERIC_PAGE_PATTERNS = [
  /^(短视频-快手|快手|抖音|小红书|笔记|视频号助手|微信视频号)$/i,
  /在抖音记录美好生活|于\d{8}发布在抖音|已经收获了\d+个喜欢，来抖音/i,
  /快手是一款国民级短视频App/i,
  /抖音短视频\s*[,，]?\s*抖音官网/i,
  /搜索小红书|小红书搜索|发现你身边的美好生活|你的生活兴趣社区|你访问的页面不见了|在小红书，分享照片和视频|小红书购物笔记|记录生活故事|快手主页/i,
  /非法请求|访问验证|安全验证|登录后查看|当前笔记暂时无法浏览|页面暂时无法访问|请在电脑上前往/i,
];
const EMBEDDED_GLOBAL_NAMES = [
  '_ROUTER_DATA', 'RENDER_DATA', '__NEXT_DATA__', '__INITIAL_STATE__',
  '__APOLLO_STATE__', '__NUXT__', 'SSR_DATA', 'INIT_STATE', 'INITIAL_STATE', 'initialState',
];
const ENGAGEMENT_LABELS = {
  view_count: '播放量', views_count: '播放量', play_count: '播放量', plays_count: '播放量',
  viewcount: '播放量', playcount: '播放量', read_count: '阅读量', readcount: '阅读量',
  like_count: '点赞', likes_count: '点赞', likecount: '点赞', digg_count: '点赞', diggcount: '点赞',
  favorite_count: '收藏', favorites_count: '收藏', collect_count: '收藏', collection_count: '收藏',
  favoritecount: '收藏', collectcount: '收藏', collectioncount: '收藏',
  share_count: '分享', shares_count: '分享', sharecount: '分享',
  forward_count: '转发', forwardcount: '转发',
  comment_count: '评论', comments_count: '评论', reply_count: '评论', commentcount: '评论', replycount: '评论',
  danmaku_count: '弹幕', danmakucount: '弹幕',
};
const COUNT_KEY_PATTERN = /^(view_count|views_count|play_count|plays_count|viewCount|playCount|read_count|readCount|like_count|likes_count|likeCount|digg_count|diggCount|favorite_count|favorites_count|collect_count|collection_count|favoriteCount|collectCount|share_count|shares_count|shareCount|forward_count|forwardCount|comment_count|comments_count|reply_count|commentCount|replyCount|danmaku_count|danmakuCount)$/i;
const TITLE_KEY_PATTERN = /^(title|headline|share_title|shareTitle|video_title|videoTitle|note_title|noteTitle)$/i;
const DESC_KEY_PATTERN = /^(desc|description|caption|content|share_desc|shareDesc)$/i;
const AUTHOR_KEY_PATTERN = /^(nickname|nickName|author|authorName|author_name|userName|user_name|accountName|creatorName|name)$/i;
const DATE_KEY_PATTERN = /^(publishTime|publish_time|createTime|create_time|uploadDate|datePublished|time)$/i;
const KEYWORD_KEY_PATTERN = /^(tags|keywords|topic|topics)$/i;

function decodeEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function cleanText(value, maxLength) {
  return decodeEntities(value).replace(/\s+/g, ' ').trim().slice(0, maxLength || 300);
}

function normalizeDate(value) {
  const text = String(value == null ? '' : value).trim();
  if (/^\d{10}$/.test(text)) {
    const date = new Date(Number(text) * 1000);
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  }
  if (/^\d{13}$/.test(text)) {
    const date = new Date(Number(text));
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  }
  return text.slice(0, 80);
}

function isGenericText(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return true;
  return GENERIC_PAGE_PATTERNS.some((pattern) => pattern.test(text));
}

function parseMetaTags(raw) {
  const metas = {};
  const metaTagRegex = /<meta\s+([^>]+)>/gi;
  let tagMatch;
  while ((tagMatch = metaTagRegex.exec(raw)) !== null) {
    const attrs = {};
    const attrRegex = /([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(tagMatch[1])) !== null) {
      attrs[attrMatch[1].toLowerCase()] = attrMatch[2] || attrMatch[3] || attrMatch[4] || '';
    }
    const key = String(attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (key && attrs.content) metas[key] = decodeEntities(attrs.content);
  }
  return metas;
}

function parseMaybeJson(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const normalized = text
    .replace(/:\s*undefined/g, ':null')
    .replace(/,\s*undefined/g, ',null')
    .replace(/\bNaN\b/g, 'null');
  for (const candidate of [text, normalized]) {
    try {
      return JSON.parse(candidate);
    } catch (error) {
      let decoded = candidate;
      try {
        decoded = decodeURIComponent(candidate);
      } catch (decodeError) {
        decoded = candidate;
      }
      if (decoded !== candidate) {
        try {
          return JSON.parse(decoded);
        } catch (decodeParseError) {
          // 继续尝试下一种清洗结果
        }
      }
    }
  }
  return null;
}

function findJsonToken(text, startAt) {
  let start = -1;
  for (let i = startAt; i < text.length; i += 1) {
    if (text[i] === '{' || text[i] === '[') {
      start = i;
      break;
    }
  }
  if (start < 0) return '';

  const stack = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      if (stack[stack.length - 1] !== expected) break;
      stack.pop();
      if (!stack.length) return text.slice(start, i + 1);
    }
  }
  return '';
}

function extractEmbeddedObjects(raw) {
  const objects = [];
  const scriptRegex = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let scriptMatch;
  while ((scriptMatch = scriptRegex.exec(raw)) !== null) {
    const attrs = String(scriptMatch[1] || '');
    const body = String(scriptMatch[2] || '').trim();
    if (!body) continue;
    if (attrs.includes('application/ld+json') || attrs.includes('__NEXT_DATA__')
      || attrs.includes('__NUXT__') || attrs.includes('__INITIAL_STATE__')) {
      const parsed = parseMaybeJson(body);
      if (parsed) objects.push(parsed);
    }
  }

  for (const name of EMBEDDED_GLOBAL_NAMES) {
    const patterns = ['window.' + name + ' =', name + ' =', 'window.' + name + '=', name + '='];
    for (const pattern of patterns) {
      let from = 0;
      while (from < raw.length) {
        const index = raw.indexOf(pattern, from);
        if (index < 0) break;
        from = index + pattern.length;
        const token = findJsonToken(raw, from);
        if (!token) continue;
        const parsed = parseMaybeJson(token);
        if (parsed) objects.push(parsed);
      }
    }
  }

  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = parseMaybeJson(trimmed);
    if (parsed) objects.push(parsed);
  }
  return objects;
}

function pathScore(path) {
  let score = 0;
  if (/note|video|aweme|feed|photo|item|detail|work|card|author/i.test(path)) score += 4;
  if (/hotlist|config|setting|manifest|route|banner|advert|login|abParams|userPageWidgets|kconf/i.test(path)) score -= 6;
  return score;
}

function collectEmbeddedFacts(objects) {
  const titles = [];
  const descriptions = [];
  const authors = [];
  const dates = [];
  const keywords = [];
  const engagements = [];
  const engagementSeen = new Set();
  const visited = new WeakSet();
  let nodes = 0;

  function addText(list, value, path, minLength) {
    if (typeof value !== 'string') return;
    const score = pathScore(path);
    if (score < 0) return;
    const text = cleanText(value, 500);
    if (text.length < minLength || isGenericText(text)) return;
    list.push({ text, score });
  }

  function addEngagement(key, value, path) {
    const score = pathScore(path);
    if (score < 0) return;
    const text = String(value == null ? '' : value).trim().slice(0, 30);
    if (!text) return;
    if (/^\d+$/.test(text) && Number(text) < 10) return;
    const label = ENGAGEMENT_LABELS[key.toLowerCase()] || cleanText(key, 20);
    const line = label + '：' + text;
    if (engagementSeen.has(line)) return;
    engagementSeen.add(line);
    engagements.push({ text: line, score });
  }

  function walk(value, path, depth) {
    if (value == null || depth > 8 || nodes > 20000) return;
    nodes += 1;
    if (typeof value === 'string' || typeof value === 'number') return;
    if (typeof value !== 'object') return;
    if (visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, path + '[' + index + ']', depth + 1));
      return;
    }

    for (const key of Object.keys(value)) {
      const item = value[key];
      const nextPath = path ? path + '.' + key : key;
      if (typeof item === 'string' || typeof item === 'number') {
        if (TITLE_KEY_PATTERN.test(key)) addText(titles, item, nextPath, 4);
        if (DESC_KEY_PATTERN.test(key)) addText(descriptions, item, nextPath, 8);
        if (AUTHOR_KEY_PATTERN.test(key)) addText(authors, item, nextPath, 2);
        if (DATE_KEY_PATTERN.test(key)) addText(dates, normalizeDate(item), nextPath, 4);
        if (KEYWORD_KEY_PATTERN.test(key)) addText(keywords, item, nextPath, 2);
        if (COUNT_KEY_PATTERN.test(key)) addEngagement(key, item, nextPath);
      } else if (Array.isArray(item) && KEYWORD_KEY_PATTERN.test(key)) {
        const words = item.filter((word) => typeof word === 'string').slice(0, 20);
        if (words.length) addText(keywords, words.join(','), nextPath, 2);
      } else {
        walk(item, nextPath, depth + 1);
      }
    }
  }

  objects.forEach((object, index) => walk(object, 'obj' + index, 0));

  function pick(list) {
    const usable = list.filter((item) => item.score >= 0 && !isGenericText(item.text));
    if (!usable.length) return '';
    usable.sort((a, b) => b.score - a.score || b.text.length - a.text.length);
    return usable[0].text;
  }

  engagements.sort((a, b) => b.score - a.score);
  return {
    title: pick(titles),
    description: pick(descriptions),
    author: pick(authors),
    date: pick(dates),
    keywords: pick(keywords),
    engagement: engagements.slice(0, 8).map((item) => item.text),
  };
}

function extractEngagement(html) {
  const raw = String(html || '');
  const found = [];
  const seen = new Set();
  function add(label, value) {
    const text = String(value == null ? '' : value).trim();
    if (!text || (/^\d+$/.test(text) && Number(text) < 10)) return;
    const line = label + '：' + text;
    if (seen.has(line)) return;
    seen.add(line);
    found.push(line);
  }

  const jsonPattern = /["']?(view_count|views_count|play_count|plays_count|viewCount|playCount|read_count|readCount|like_count|likes_count|likeCount|digg_count|diggCount|favorite_count|favorites_count|collect_count|collection_count|favoriteCount|collectCount|share_count|shares_count|shareCount|forward_count|forwardCount|comment_count|comments_count|reply_count|commentCount|replyCount|danmaku_count|danmakuCount)["']?\s*[:：]\s*"?(\d{1,15}(?:\.\d+)?[万亿wqWQ]?)"?(?![A-Za-z0-9_])/gi;
  let match;
  while ((match = jsonPattern.exec(raw)) !== null && found.length < 12) {
    const key = match[1].toLowerCase();
    add(ENGAGEMENT_LABELS[key] || match[1], match[2]);
  }

  const text = decodeEntities(
    raw.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ');
  const cnPattern = /(播放量|播放|观看量|点赞|收藏|分享|评论|弹幕)\s*[:：]?\s*(\d+(?:\.\d+)?[万亿wqWQ]|\d{2,})/g;
  while ((match = cnPattern.exec(text)) !== null && found.length < 12) {
    add(match[1], match[2]);
  }
  return found.slice(0, 8);
}

function extractLinkContext(html) {
  const raw = String(html || '').slice(0, 2000000);
  const metas = parseMetaTags(raw);
  const embedded = collectEmbeddedFacts(extractEmbeddedObjects(raw));
  const titleTag = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

  let title = metas['og:title'] || metas['twitter:title'] || metas.title || '';
  if (isGenericText(title)) title = embedded.title;
  if (!title && titleTag) title = cleanText(titleTag[1], 300);
  if (isGenericText(title)) title = '';

  let description = metas['og:description'] || metas['twitter:description'] || metas.description || '';
  if (isGenericText(description)) description = embedded.description;
  if (isGenericText(description)) description = '';

  let author = isGenericText(embedded.author) ? '' : embedded.author;
  const authorInDescription = description.match(/视频作者\s*[:：]?\s*([^,，。;\n]+)/);
  if (authorInDescription) author = cleanText(authorInDescription[1], 100);
  const date = embedded.date || '';
  const keywords = metas.keywords || embedded.keywords || '';
  const engagementSeen = new Set();
  const engagement = [];
  const contentDetected = Boolean(title || description || date || embedded.engagement.length);
  const engagementSources = embedded.engagement.concat(contentDetected ? extractEngagement(raw) : []);
  for (const item of engagementSources) {
    if (!item || engagementSeen.has(item)) continue;
    engagementSeen.add(item);
    engagement.push(item);
    if (engagement.length >= 8) break;
  }
  const hasContent = Boolean(title || description || date || engagement.length);
  if (!hasContent) author = '';
  const lines = [];
  if (title) lines.push('页面标题：' + cleanText(title, 300));
  if (description) lines.push('页面描述：' + cleanText(description, 1000));
  if (author) lines.push('页面作者：' + cleanText(author, 100));
  if (date) lines.push('发布时间：' + cleanText(date, 80));
  if (keywords && hasContent) lines.push('页面关键词：' + cleanText(keywords, 300));
  if (engagement.length) lines.push('页面可见互动数据：' + engagement.join('；'));
  return lines.join('\n').slice(0, 3000);
}

function getPlatform(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') return 'bilibili';
  if (host === 'douyin.com' || host.endsWith('.douyin.com') || host.endsWith('.iesdouyin.com')) return 'douyin';
  if (host === 'kuaishou.com' || host.endsWith('.kuaishou.com')) return 'kuaishou';
  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com' || host.endsWith('.xhslink.com') || host === 'rednote.com') return 'xiaohongshu';
  if (host === 'weixin.qq.com' || host.endsWith('.weixin.qq.com')) return 'wechat';
  return '';
}

function isBlockedHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  const private172 = host.match(/^172\.(\d+)\./);
  return Boolean(private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31);
}

function buildUrlCandidates(original, finalHref) {
  const candidates = [];
  const seen = new Set();
  function add(href, userAgent) {
    if (!href) return;
    try {
      const parsed = new URL(href);
      if (!['http:', 'https:'].includes(parsed.protocol) || isBlockedHost(parsed.hostname)) return;
      const key = userAgent + '|' + parsed.href;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push({ url: parsed.href, userAgent });
    } catch (error) {
      // 忽略无效候选地址
    }
  }

  add(original.href, DESKTOP_UA);
  add(original.href, MOBILE_UA);

  let final = original;
  if (finalHref && finalHref !== original.href) {
    try {
      final = new URL(finalHref);
      add(final.href, DESKTOP_UA);
      add(final.href, MOBILE_UA);
    } catch (error) {
      final = original;
    }
  }

  const platform = getPlatform(final.hostname);
  const idMatch = final.pathname.match(/\/(?:video|short-video|explore|discovery\/item)\/([A-Za-z0-9_-]+)/);
  const id = idMatch ? idMatch[1] : '';
  if (platform === 'douyin' && /^\d+$/.test(id)) {
    const shareUrl = 'https://www.iesdouyin.com/share/video/' + id + '/';
    add(shareUrl, MOBILE_UA);
    add(shareUrl, DESKTOP_UA);
  }
  if (platform === 'kuaishou' && id) {
    add('https://v.m.chenzhongtech.com/fw/photo/' + id, MOBILE_UA);
    add('https://www.kuaishou.com/short-video/' + id + final.search, DESKTOP_UA);
    add('https://www.kuaishou.com/short-video/' + id + final.search, MOBILE_UA);
  }
  if (platform === 'xiaohongshu' && id) {
    add('https://www.xiaohongshu.com/explore/' + id + final.search, DESKTOP_UA);
    add('https://www.xiaohongshu.com/explore/' + id + final.search, MOBILE_UA);
    add('https://www.xiaohongshu.com/discovery/item/' + id + final.search, MOBILE_UA);
  }
  if (platform === 'bilibili' && id) {
    add('https://m.bilibili.com/video/' + id, MOBILE_UA);
  }
  return candidates;
}

async function fetchPage(href, userAgent, signal) {
  let current = href;
  for (let hop = 0; hop < 5; hop += 1) {
    const response = await fetch(current, {
      headers: {
        'User-Agent': userAgent,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Cache-Control': 'no-cache',
      },
      redirect: 'manual',
      signal,
    });
    if (REDIRECT_CODES.includes(response.status)) {
      const location = response.headers.get('location');
      await response.arrayBuffer().catch(() => {});
      if (!location) throw new Error('跳转地址缺失');
      const next = new URL(location, current);
      if (!['http:', 'https:'].includes(next.protocol) || isBlockedHost(next.hostname)) {
        throw new Error('跳转到不允许的地址');
      }
      current = next.href;
      continue;
    }
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (!/(text\/html|application\/xhtml\+xml|application\/json|text\/plain)/i.test(contentType)) {
      throw new Error('目标页面不是可读取的文本');
    }
    const text = await response.text();
    return { text, finalUrl: current, contentType };
  }
  throw new Error('跳转次数过多');
}

async function handleLinkContext(req, res, url) {
  const target = url.searchParams.get('url') || '';
  let parsed;
  try {
    parsed = new URL(target);
  } catch (error) {
    return sendJson(res, 400, { fetched: false, error: '链接格式不正确' });
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || isBlockedHost(parsed.hostname)) {
    return sendJson(res, 400, { fetched: false, error: '仅支持公网 http/https 链接' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let context = '';
  let finalHref = parsed.href;
  try {
    try {
      const first = await fetchPage(parsed.href, DESKTOP_UA, controller.signal);
      finalHref = first.finalUrl;
      context = extractLinkContext(first.text);
    } catch (error) {
      // 首个地址失败时仍然尝试平台候选地址
    }

    const tried = new Set([DESKTOP_UA + '|' + parsed.href]);
    for (const candidate of buildUrlCandidates(parsed, finalHref)) {
      if (controller.signal.aborted) break;
      const key = candidate.userAgent + '|' + candidate.url;
      if (tried.has(key)) continue;
      tried.add(key);
      try {
        const page = await fetchPage(candidate.url, candidate.userAgent, controller.signal);
        const candidateContext = extractLinkContext(page.text);
        if (candidateContext) {
          context = candidateContext;
          break;
        }
      } catch (error) {
        // 单个候选地址失败不影响其他候选
      }
    }

    return sendJson(res, 200, {
      fetched: Boolean(context),
      context,
      error: context ? undefined : '页面未提供可读取的视频信息，可能需要登录或平台限制',
    });
  } catch (error) {
    return sendJson(res, 200, { fetched: false, context: '', error: '无法读取目标页面' });
  } finally {
    clearTimeout(timeout);
  }
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (error) {
    res.writeHead(400);
    return res.end('Bad Request');
  }

  if (url.pathname === '/api/ai') {
    return handleAi(req, res);
  }

  if (url.pathname === '/api/link-context') {
    if (req.method !== 'GET') {
      return sendJson(res, 405, { fetched: false, error: '方法不允许' });
    }
    return handleLinkContext(req, res, url);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end('Method Not Allowed');
  }
  serveStatic(req, res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('静态服务已启动： http://0.0.0.0:' + PORT);
});
