'use strict';

/**
 * 和平精英 · 热点话题分析 —— 静态托管与 AI 代理服务
 *
 * 数据与图片使用 WorkBuddy 云服务，AI 由本服务服务端代理：
 *  - 数据库：public.hotspot_topics（读取可由前端 SDK 直连，写入统一经服务端代理并校验）
 *  - AI：POST /api/ai 代理 tokenlink chat/completions，密钥只从环境变量读取
 *  - 页面上下文：GET /api/link-context 抓取公开页面标题/描述
 *  - 热点写入：POST/PATCH/DELETE /api/topics、POST /api/topics/move
 * 本服务负责静态托管、AI 代理、页面上下文与热点写代理。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns');
const net = require('node:net');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream');
const { promisify } = require('node:util');

const dnsLookup = promisify(dns.lookup);
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const AI_API_URL = process.env.AI_API_URL || 'https://tokenlink.woa.com/openapi/v1/chat/completions';
const AI_MODEL = process.env.AI_MODEL || 'hy4';
const AI_API_KEY = process.env.AI_API_KEY || 'sk-30cc3494ce6c396a550b19bff3cf5f87d3670a27aea77972e47d8d42d7855360';
const CLOUD_ENDPOINT = process.env.CLOUD_ENDPOINT || 'https://hottop.app-tencent.workbuddy.host';
const CLOUD_PUBLISHABLE_KEY = process.env.CLOUD_PUBLISHABLE_KEY || 'wbpk_Z6t0ABjvXEgAfpJforjdXD_tp0cDqywusPEaahMJ9iuYARGGNqukE3T';
const CLOUD_ACCESS_KEY = process.env.CLOUD_ACCESS_KEY || CLOUD_PUBLISHABLE_KEY;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE_URL_LENGTH = 500000;
const WRITE_RATE_LIMIT = Number(process.env.WRITE_RATE_LIMIT) || 10;
const WRITE_BODY_LIMIT = 12 * 1024 * 1024;
const AI_RATE_LIMIT = Number(process.env.AI_RATE_LIMIT) || 8;
const LINK_RATE_LIMIT = Number(process.env.LINK_RATE_LIMIT) || 20;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https:; object-src 'none'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const RATE_LIMITS = new Map();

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

function setSecurityHeaders(res) {
  for (const name of Object.keys(SECURITY_HEADERS)) {
    res.setHeader(name, SECURITY_HEADERS[name]);
  }
}

function sendFile(filePath, res, status, headers) {
  res.writeHead(status, headers);
  pipeline(fs.createReadStream(filePath), res, (error) => {
    if (!error) return;
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Internal Server Error');
    }
    res.destroy();
  });
}

function getClientIp(req) {
  return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'unknown';
}

function allowRequest(req, res, bucket, limit, windowMs) {
  const now = Date.now();
  const key = bucket + '|' + getClientIp(req);
  let entry = RATE_LIMITS.get(key);
  if (!entry || now - entry.start >= windowMs) {
    entry = { start: now, count: 0 };
    RATE_LIMITS.set(key, entry);
  }
  entry.count += 1;
  if (entry.count > limit) {
    sendJson(res, 429, { error: '请求过于频繁，请稍后重试' });
    return false;
  }
  if (RATE_LIMITS.size > 2000) {
    for (const [mapKey, mapValue] of RATE_LIMITS) {
      if (now - mapValue.start >= windowMs) RATE_LIMITS.delete(mapKey);
    }
  }
  return true;
}

function isPublicIp(address) {
  const ip = String(address || '').toLowerCase();
  if (ip.startsWith('::ffff:')) return isPublicIp(ip.slice(7));
  if (ip === '::' || ip === '::1' || ip === '0.0.0.0') return false;
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127 || parts[0] >= 224) return false;
    if (parts[0] === 169 && parts[1] === 254) return false;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return false;
    if (parts[0] === 192 && parts[1] === 168) return false;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return false;
    return true;
  }
  if (version === 6) {
    if (/^f[cd]/.test(ip)) return false;
    if (/^fe[89ab]/.test(ip)) return false;
    if (/^ff/.test(ip)) return false;
    return true;
  }
  return false;
}

async function assertPublicHost(hostname) {
  if (isBlockedHost(hostname)) throw new Error('不允许访问该地址');
  let addresses;
  try {
    addresses = await dnsLookup(hostname, { all: true });
  } catch (error) {
    throw new Error('域名解析失败');
  }
  if (!addresses || !addresses.length || !addresses.every((item) => isPublicIp(item.address))) {
    throw new Error('目标地址不在公网');
  }
}

async function readTextWithLimit(response, limit) {
  if (!response.body || !response.body.getReader) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let received = 0;
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    received += result.value.byteLength;
    if (received > limit) {
      await reader.cancel();
      throw new Error('响应内容过大');
    }
    text += decoder.decode(result.value, { stream: true });
  }
  return text + decoder.decode();
}

const TOPIC_TAGS = ['搞笑', '整活', '攻略', '教程', '测评', '实况', '资讯', '剧情', '剪辑', '灵感', '其他'];
const NOTE_FORMATS = ['视频', '图文', '图文/视频皆可'];
const SOURCE_VALUES = {
  douyin: 'douyin', '抖音': 'douyin', hot: 'douyin', hotlist: 'douyin', '热榜': 'douyin', video: 'douyin', '视频': 'douyin',
  kuaishou: 'kuaishou', '快手': 'kuaishou',
  xhs: 'xiaohongshu', xiaohongshu: 'xiaohongshu', '小红书': 'xiaohongshu',
  bilibili: 'bilibili', bili: 'bilibili', 'b站': 'bilibili', '哔哩哔哩': 'bilibili',
  wechat_channels: 'wechat_channels', wechat: 'wechat_channels', weixin: 'wechat_channels', '视频号': 'wechat_channels', '微信视频号': 'wechat_channels',
};

function cleanString(value, maxLength) {
  return String(value == null ? '' : value).trim().slice(0, maxLength || 200);
}

function todayString() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

function isDateString(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(text + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

function validHttpUrl(value, maxLength) {
  const text = cleanString(value, maxLength || 500);
  if (!text) return '';
  try {
    const parsed = new URL(text);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
  } catch (error) {
    return '';
  }
}

function safeImageUrl(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.length > MAX_IMAGE_URL_LENGTH) return '';
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(text)) return text;
  return validHttpUrl(text, MAX_IMAGE_URL_LENGTH);
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function canonicalSourceValue(source) {
  const value = cleanString(source, 40).toLowerCase();
  const latin = value.match(/[a-z_]+/);
  if (latin && SOURCE_VALUES[latin[0]]) return SOURCE_VALUES[latin[0]];
  return SOURCE_VALUES[value] || '';
}

function normalizeSourceValue(source) {
  return canonicalSourceValue(source) || 'douyin';
}

function normalizeTagList(input) {
  if (!Array.isArray(input)) return [];
  const result = [];
  for (const tag of input) {
    const value = cleanString(tag, 30);
    if (TOPIC_TAGS.includes(value) && !result.includes(value) && result.length < 12) result.push(value);
  }
  return result;
}

function normalizeTopicRow(payload, idValue, createdAtValue, existingRow) {
  const dateValue = cleanString(payload && payload.date, 10);
  const date = isDateString(dateValue) ? dateValue : todayString();
  const rating = Number(payload && payload.recommendationRating);
  const rankValue = payload && payload.priorityRank != null
    ? payload.priorityRank
    : (existingRow && existingRow.priority_rank);
  const rank = Number(rankValue);
  const reasonValue = payload && payload.priorityReason != null
    ? payload.priorityReason
    : (existingRow && existingRow.priority_reason);
  const refs = Array.isArray(payload && payload.refLinks)
    ? [...new Set(payload.refLinks.map((item) => validHttpUrl(item, 500)).filter(Boolean))].slice(0, 20)
    : [];
  const images = Array.isArray(payload && payload.images)
    ? payload.images.slice(0, 10).map((image) => {
        const url = safeImageUrl(image && image.url);
        return {
          id: cleanString(image && image.id, 80),
          url,
          thumbUrl: safeImageUrl(image && image.thumbUrl) || url,
        };
      }).filter((image) => image.url)
    : [];
  const now = new Date().toISOString();
  const createdAt = cleanString(createdAtValue, 40) || cleanString(payload && payload.createdAt, 40);
  const isIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(createdAt);
  return {
    id: cleanString(idValue || ('hp-' + crypto.randomUUID()), 120),
    topic_name: cleanString(payload && payload.topicName, 120),
    source: normalizeSourceValue(payload && payload.source),
    note_format: NOTE_FORMATS.includes(payload && payload.noteFormat) ? payload.noteFormat : '图文/视频皆可',
    date,
    heat: cleanString(payload && payload.heat, 20),
    tags_json: JSON.stringify(normalizeTagList(payload && payload.authorTags)),
    recommendation_rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    priority_rank: Number.isInteger(rank) && rank > 0 ? rank : null,
    priority_reason: cleanString(reasonValue, 500),
    content_brief: cleanString(payload && payload.contentBrief, 2000),
    adaptation: cleanString(payload && payload.adaptation, 500),
    video_url: validHttpUrl(payload && payload.videoUrl, 500),
    ref_links_json: JSON.stringify(refs),
    images_json: JSON.stringify(images),
    created_at: isIso ? createdAt : now,
    updated_at: now,
  };
}

function validateTopicPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '请求体格式无效';
  if (!cleanString(payload.topicName, 120)) return '请填写热点话题';
  if (String(payload.topicName || '').trim().length > 120) return '热点话题过长';
  if (payload.date != null && !isDateString(cleanString(payload.date, 10))) return '日期格式无效';
  if (!canonicalSourceValue(payload.source)) return '请选择有效的图片来源';
  if (!NOTE_FORMATS.includes(payload.noteFormat)) return '请选择有效的内容形式';

  const videoUrl = cleanString(payload.videoUrl, 500);
  if (videoUrl && !validHttpUrl(videoUrl, 500)) return '视频链接仅支持 http/https';

  if (Array.isArray(payload.refLinks)) {
    if (payload.refLinks.length > 20) return '参考链接最多 20 条';
    for (const link of payload.refLinks) {
      const value = cleanString(link, 500);
      if (value && !validHttpUrl(value, 500)) return '参考链接仅支持 http/https';
    }
  }

  if (Array.isArray(payload.images)) {
    if (payload.images.length > 10) return '图片最多 10 张';
    for (const image of payload.images) {
      if (!image || typeof image !== 'object') return '图片数据格式无效';
      if (String(image.url || '').length > MAX_IMAGE_URL_LENGTH || String(image.thumbUrl || '').length > MAX_IMAGE_URL_LENGTH) {
        return '图片过大，请压缩后再试';
      }
      if (!safeImageUrl(image.url)) return '图片地址仅支持 http/https 或 base64 图片';
      if (image.thumbUrl && !safeImageUrl(image.thumbUrl)) return '图片缩略图地址格式无效';
    }
  }
  return '';
}

function rowToTopic(row) {
  const date = isDateString(row && row.date) ? row.date : todayString();
  const match = date.match(/(\d+)-(\d+)-(\d+)/);
  const images = parseJsonArray(row && row.images_json)
    .filter((image) => image && image.url)
    .map((image) => ({
      id: String(image.id || ''),
      url: String(image.url),
      thumbUrl: String(image.thumbUrl || image.url || ''),
    }));
  const rating = Number(row && row.recommendation_rating);
  const rank = Number(row && row.priority_rank);
  return {
    id: String(row && row.id || ''),
    topicName: String(row && row.topic_name || ''),
    source: normalizeSourceValue(row && row.source),
    noteFormat: String(row && row.note_format || '图文/视频皆可'),
    date,
    dateLabel: match ? parseInt(match[2], 10) + '月' + parseInt(match[3], 10) + '日' : date,
    heat: String(row && row.heat || ''),
    authorTags: normalizeTagList(parseJsonArray(row && row.tags_json)),
    recommendationRating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    priorityRank: Number.isInteger(rank) && rank > 0 ? rank : null,
    priorityReason: String(row && row.priority_reason || ''),
    contentBrief: String(row && row.content_brief || ''),
    adaptation: String(row && row.adaptation || ''),
    videoUrl: validHttpUrl(row && row.video_url, 500),
    refLinks: parseJsonArray(row && row.ref_links_json).map((item) => String(item)).filter(Boolean),
    images,
    createdAt: String(row && row.created_at || ''),
    updatedAt: String(row && row.updated_at || ''),
  };
}

async function cloudRest(method, pathAndQuery, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const base = CLOUD_ENDPOINT.replace(/\/+$/, '') + '/';
    const url = new URL(pathAndQuery.replace(/^\/+/, ''), base);
    const headers = {
      'x-wb-webapp-access-key': CLOUD_ACCESS_KEY,
      Accept: 'application/json',
      Prefer: 'return=representation',
    };
    let bodyText;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyText = JSON.stringify(body);
    }
    const response = await fetch(url, { method, headers, body: bodyText, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) throw new Error('云数据库请求失败（HTTP ' + response.status + '）');
    if (!text) return [];
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error('云数据库返回内容不是合法 JSON');
    }
  } finally {
    clearTimeout(timeout);
  }
}

function validTopicId(value) {
  const id = cleanString(value, 120);
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : '';
}

async function handleTopicWrite(req, res, url) {
  if (!['POST', 'PATCH', 'DELETE'].includes(req.method)) {
    return sendJson(res, 405, { error: '方法不允许' });
  }
  if (!allowRequest(req, res, 'write', WRITE_RATE_LIMIT, RATE_WINDOW_MS)) return;

  let body;
  try {
    body = await readJsonBody(req, WRITE_BODY_LIMIT);
  } catch (error) {
    return sendJson(res, 400, { error: error.message || '请求体解析失败' });
  }

  if (req.method === 'POST' || req.method === 'PATCH') {
    const invalid = validateTopicPayload(body);
    if (invalid) return sendJson(res, 400, { error: invalid });
  }

  const resource = '.cloud/database/rest/hotspot_topics';
  try {
    if (req.method === 'POST' && url.pathname === '/api/topics') {
      const row = normalizeTopicRow(body);
      const saved = await cloudRest('POST', resource, row);
      return sendJson(res, 200, { topic: rowToTopic(saved[0] || row) });
    }

    if (req.method === 'PATCH' && url.pathname === '/api/topics') {
      const id = validTopicId(body && body.id);
      if (!id) return sendJson(res, 400, { error: '请提供有效的热点 id' });
      const existing = await cloudRest('GET', resource + '?select=*&id=eq.' + encodeURIComponent(id));
      if (!existing.length) return sendJson(res, 404, { error: '没有找到要更新的热点' });
      const row = normalizeTopicRow(body, id, existing[0].created_at, existing[0]);
      const saved = await cloudRest('PATCH', resource + '?id=eq.' + encodeURIComponent(id), row);
      return sendJson(res, 200, { topic: rowToTopic(saved[0] || Object.assign({ id }, row)) });
    }

    if (req.method === 'DELETE' && url.pathname === '/api/topics') {
      const id = validTopicId(body && body.id);
      const date = cleanString(body && body.date, 10);
      let query;
      if (id) query = 'id=eq.' + encodeURIComponent(id);
      else if (isDateString(date)) query = 'date=eq.' + encodeURIComponent(date);
      else return sendJson(res, 400, { error: '请提供热点 id 或有效日期' });
      const deleted = await cloudRest('DELETE', resource + '?' + query + '&select=*');
      return sendJson(res, 200, { deleted: deleted.length });
    }

    return sendJson(res, 405, { error: '方法不允许' });
  } catch (error) {
    return sendJson(res, 502, { error: error.message || '写操作失败' });
  }
}

function compareRows(a, b) {
  return String(b.date || '').localeCompare(String(a.date || ''))
    || String(b.created_at || '').localeCompare(String(a.created_at || ''))
    || String(a.id || '').localeCompare(String(b.id || ''));
}

async function handleTopicMove(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' });
  if (!allowRequest(req, res, 'write', WRITE_RATE_LIMIT, RATE_WINDOW_MS)) return;

  let body;
  try {
    body = await readJsonBody(req, 16 * 1024);
  } catch (error) {
    return sendJson(res, 400, { error: error.message || '请求体解析失败' });
  }
  const id = validTopicId(body && body.id);
  const direction = body && body.direction === 'up' ? -1 : (body && body.direction === 'down' ? 1 : 0);
  if (!id || !direction) return sendJson(res, 400, { error: '请提供热点 id 和移动方向' });

  const resource = '.cloud/database/rest/hotspot_topics';
  try {
    const rows = (await cloudRest('GET', resource + '?select=*&order=date.desc,created_at.desc')).slice().sort(compareRows);
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) return sendJson(res, 404, { error: '没有找到要移动的热点' });
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= rows.length || rows[targetIndex].date !== rows[index].date) {
      return sendJson(res, 200, { moved: false, reason: direction < 0 ? '已经是当天第一条' : '已经是当天最后一条' });
    }

    const current = rows[index];
    const target = rows[targetIndex];
    const currentTime = String(current.created_at || '');
    const targetTime = String(target.created_at || '');
    let nextCurrentTime = targetTime;
    let nextTargetTime = currentTime;
    if (!nextCurrentTime || !nextTargetTime || nextCurrentTime === nextTargetTime) {
      const base = Date.now();
      const earlier = new Date(base).toISOString();
      const later = new Date(base + 1).toISOString();
      nextCurrentTime = direction < 0 ? later : earlier;
      nextTargetTime = direction < 0 ? earlier : later;
    }
    const now = new Date().toISOString();
    await cloudRest('PATCH', resource + '?id=eq.' + encodeURIComponent(current.id), { created_at: nextCurrentTime, updated_at: now });
    await cloudRest('PATCH', resource + '?id=eq.' + encodeURIComponent(target.id), { created_at: nextTargetTime, updated_at: now });
    return sendJson(res, 200, { moved: true, id, targetId: target.id, direction });
  } catch (error) {
    return sendJson(res, 502, { error: error.message || '移动失败' });
  }
}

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
    const requestedExt = path.extname(file).toLowerCase();
    if (requestedExt && requestedExt !== '.html') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    // 无扩展名的前端路由回退到首页
    const fallback = path.join(PUBLIC_DIR, 'index.html');
    if (!fs.existsSync(fallback)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    return sendFile(fallback, res, 200, {
      'Content-Type': MIME['.html'],
      'Cache-Control': 'no-cache',
    });
  }

  const ext = path.extname(file).toLowerCase();
  return sendFile(file, res, 200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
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
    body = await readJsonBody(req, 128 * 1024);
  } catch (error) {
    return sendJson(res, 400, { error: error.message || '请求体解析失败' });
  }

  if (Array.isArray(body.messages)) {
    return sendJson(res, 400, { error: '不支持自定义消息数组' });
  }
  const system = typeof body.system === 'string' ? body.system.slice(0, 20000) : '';
  const user = typeof body.user === 'string' ? body.user.slice(0, 20000) : '';
  if (!system.trim() || !user.trim()) {
    return sendJson(res, 400, { error: '缺少有效的 AI 提问内容' });
  }
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];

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
      return sendJson(res, 502, { error: 'AI 上游请求失败（HTTP ' + upstream.status + '）' });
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
      error: aborted ? 'AI 请求超时，请稍后重试' : 'AI 请求失败，请稍后重试',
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
  like_count: '点赞', likes_count: '点赞', likecount: '点赞', liked_count: '点赞', likedcount: '点赞',
  digg_count: '点赞', diggcount: '点赞',
  favorite_count: '收藏', favorites_count: '收藏', collect_count: '收藏', collection_count: '收藏',
  favoritecount: '收藏', collectcount: '收藏', collectioncount: '收藏',
  collected_count: '收藏', collectedcount: '收藏',
  share_count: '分享', shares_count: '分享', sharecount: '分享',
  forward_count: '转发', forwardcount: '转发',
  comment_count: '评论', comments_count: '评论', reply_count: '评论', commentcount: '评论', replycount: '评论',
  danmaku_count: '弹幕', danmakucount: '弹幕',
};
const EXCLUDED_ENGAGEMENT_KEYS = new Set(['likeviewcount']);
const COUNT_KEY_PATTERN = /^(view_count|views_count|play_count|plays_count|viewCount|playCount|read_count|readCount|like_count|likes_count|liked_count|likeCount|likedCount|digg_count|diggCount|favorite_count|favorites_count|collect_count|collection_count|collected_count|favoriteCount|collectCount|collectedCount|share_count|shares_count|shareCount|forward_count|forwardCount|comment_count|comments_count|reply_count|commentCount|replyCount|danmaku_count|danmakuCount)$/i;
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
    if (EXCLUDED_ENGAGEMENT_KEYS.has(String(key).toLowerCase())) return;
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

  const jsonPattern = /(?<![A-Za-z0-9_])["']?(view_count|views_count|play_count|plays_count|viewCount|playCount|read_count|readCount|like_count|likes_count|liked_count|likeCount|likedCount|digg_count|diggCount|favorite_count|favorites_count|collect_count|collection_count|collected_count|favoriteCount|collectCount|collectedCount|share_count|shares_count|shareCount|forward_count|forwardCount|comment_count|comments_count|reply_count|commentCount|replyCount|danmaku_count|danmakuCount)["']?(?![A-Za-z0-9_])\s*[:：]\s*"?((?:\d{1,3}(?:,\d{3})+|\d{1,15})(?:\.\d+)?[万亿wqWQ]?)"?(?![A-Za-z0-9_])/gi;
  let match;
  while ((match = jsonPattern.exec(raw)) !== null && found.length < 12) {
    const key = match[1].toLowerCase();
    if (EXCLUDED_ENGAGEMENT_KEYS.has(key)) continue;
    add(ENGAGEMENT_LABELS[key] || match[1], match[2]);
  }

  const text = decodeEntities(
    raw.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ');
  const cnPattern = /(播放量|播放|观看量|点赞|收藏|分享|评论|弹幕)\s*[:：]?\s*((?:\d{1,3}(?:,\d{3})+|\d{2,})(?:\.\d+)?[万亿wqWQ]?)/g;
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

function estimateXiaohongshuHeat(context) {
  const line = String(context || '')
    .split('\n')
    .find((item) => item.startsWith('页面可见互动数据：'));
  if (!line || /播放量|观看量|阅读量/.test(line)) return '';

  function parseCount(label) {
    const match = line.match(new RegExp(label + '[:：]\\s*(\\d[\\d,]*(?:\\.\\d+)?[万亿wqWQ]?)'));
    if (!match) return 0;
    const value = match[1];
    const numeric = Number(value.replace(/,/g, '').replace(/[万亿wqWQ]/g, ''));
    if (!Number.isFinite(numeric)) return 0;
    const unit = value.slice(-1);
    if (unit === '万' || unit === 'w' || unit === 'W') return numeric * 10000;
    if (unit === '亿') return numeric * 100000000;
    if (unit === 'q' || unit === 'Q') return numeric * 1000;
    return numeric;
  }

  const likes = parseCount('点赞');
  const collects = parseCount('收藏');
  const comments = parseCount('评论');
  const shares = parseCount('分享');
  if (!likes && !collects && !comments && !shares) return '';

  const score = likes * 16 + collects * 30 + comments * 50 + shares * 60;
  if (!Number.isFinite(score) || score <= 0) return '';
  const rounded = Math.round(score / 1000) / 10;
  const heat = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return '参考热度估算：' + heat + 'w';
}

function getPlatform(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') return 'bilibili';
  if (host === 'douyin.com' || host.endsWith('.douyin.com') || host.endsWith('.iesdouyin.com')) return 'douyin';
  if (host === 'kuaishou.com' || host.endsWith('.kuaishou.com')) return 'kuaishou';
  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com' || host.endsWith('.xhslink.com') || host === 'rednote.com') return 'xiaohongshu';
  if (host === 'weixin.qq.com' || host.endsWith('.weixin.qq.com')) return 'wechat_channels';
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
    let currentUrl;
    try {
      currentUrl = new URL(current);
    } catch (error) {
      throw new Error('链接格式不正确');
    }
    await assertPublicHost(currentUrl.hostname);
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
    const text = await readTextWithLimit(response, MAX_PAGE_BYTES);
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

    if (getPlatform(parsed.hostname) === 'xiaohongshu') {
      const estimate = estimateXiaohongshuHeat(context);
      if (estimate) context += '\n' + estimate;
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
  setSecurityHeaders(res);
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (error) {
    res.writeHead(400);
    return res.end('Bad Request');
  }

  if (url.pathname === '/config.js') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end('Method Not Allowed');
    }
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    return res.end('window.APP_CONFIG=' + JSON.stringify({
      cloudEndpoint: CLOUD_ENDPOINT,
      publishableKey: CLOUD_PUBLISHABLE_KEY,
      allowedImageTypes: ALLOWED_IMAGE_TYPES,
      maxImageUrlLength: MAX_IMAGE_URL_LENGTH,
    }) + ';');
  }

  if (url.pathname === '/api/ai') {
    if (!allowRequest(req, res, 'ai', AI_RATE_LIMIT, RATE_WINDOW_MS)) return;
    return handleAi(req, res);
  }

  if (url.pathname === '/api/link-context') {
    if (req.method !== 'GET') {
      return sendJson(res, 405, { fetched: false, error: '方法不允许' });
    }
    if (!allowRequest(req, res, 'link', LINK_RATE_LIMIT, RATE_WINDOW_MS)) return;
    return handleLinkContext(req, res, url);
  }

  if (url.pathname === '/api/topics') {
    return handleTopicWrite(req, res, url);
  }

  if (url.pathname === '/api/topics/move') {
    return handleTopicMove(req, res);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end('Method Not Allowed');
  }
  serveStatic(req, res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('静态服务已启动： http://0.0.0.0:' + PORT);
  if (!AI_API_KEY) console.warn('警告：未配置 AI_API_KEY，/api/ai 将不可用');
});
