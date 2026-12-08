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

function extractEngagement(html) {
  const raw = String(html || '');
  const found = [];
  const seen = new Set();
  const labels = {
    view: '播放量', views: '播放量', play: '播放量', plays: '播放量',
    like: '点赞', likes: '点赞', favorite: '收藏', favorites: '收藏', collect: '收藏',
    share: '分享', shares: '分享', comment: '评论', comments: '评论', reply: '评论', danmaku: '弹幕',
  };
  function add(label, value) {
    const v = String(value == null ? '' : value).trim();
    if (!v) return;
    const key = label + '：' + v;
    if (seen.has(key)) return;
    seen.add(key);
    found.push(key);
  }

  const jsonPattern = /["']?(view|views|play|plays|like|likes|favorite|favorites|collect|share|shares|comment|comments|reply|danmaku)["']?\s*[:：]\s*(\d{1,15})/gi;
  let match;
  while ((match = jsonPattern.exec(raw)) !== null && found.length < 12) {
    add(labels[match[1].toLowerCase()] || match[1], match[2]);
  }

  const text = decodeEntities(
    raw.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ');
  const cnPattern = /(播放量|播放|观看量|点赞|收藏|分享|评论|弹幕)\s*[:：]?\s*(\d+(?:\.\d+)?[万亿]?)/g;
  while ((match = cnPattern.exec(text)) !== null && found.length < 12) {
    add(match[1], match[2]);
  }
  return found.slice(0, 8);
}

function extractLinkContext(html) {
  const raw = String(html || '').slice(0, 2000000);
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
    const key = String(attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content) metas[key] = decodeEntities(attrs.content);
  }

  const titleTag = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = metas['og:title'] || metas['twitter:title'] || metas.title || (titleTag ? decodeEntities(titleTag[1]) : '');
  const description = metas['og:description'] || metas['twitter:description'] || metas.description || '';
  const keywords = metas.keywords || '';
  const engagement = extractEngagement(raw);
  const lines = [];
  if (title) lines.push('页面标题：' + title.slice(0, 300));
  if (description) lines.push('页面描述：' + description.slice(0, 1000));
  if (keywords) lines.push('页面关键词：' + keywords.slice(0, 300));
  if (engagement.length) lines.push('页面可见互动数据：' + engagement.join('；'));
  return lines.join('\n').slice(0, 3000);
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
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(parsed.href, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const contentType = String(response.headers.get('content-type') || '');
    if (!response.ok || !contentType.includes('text/html')) {
      return sendJson(res, 200, { fetched: false, error: '目标页面不是可读取的 HTML' });
    }
    const html = await response.text();
    const context = extractLinkContext(html);
    return sendJson(res, 200, { fetched: Boolean(context), context });
  } catch (error) {
    return sendJson(res, 200, { fetched: false, error: '无法读取目标页面' });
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
