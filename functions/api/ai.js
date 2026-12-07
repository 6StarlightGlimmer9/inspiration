const ALLOWED_TAGS = ['赛季前瞻', '版本解析', '武器测评', '战术攻略', '皮肤外观', '赛事高光', '搞笑整活', '真人实况'];
const PLATFORMS = [
  { id: 'douyin', label: '抖音', hosts: ['douyin.com'] },
  { id: 'kuaishou', label: '快手', hosts: ['kuaishou.com'] },
  { id: 'xiaohongshu', label: '小红书', hosts: ['xiaohongshu.com', 'xhslink.com'] },
  { id: 'bilibili', label: 'B站', hosts: ['bilibili.com', 'b23.tv'] },
  { id: 'wechat_channels', label: '微信视频号', hosts: ['weixin.qq.com'] },
];
const PLATFORM_IDS = PLATFORMS.map(item => item.id);
const SOURCE_ALIASES = {
  hot: 'douyin', hotlist: 'douyin', '热榜': 'douyin',
  video: 'douyin', '视频': 'douyin', douyin: 'douyin', '抖音': 'douyin',
  kuaishou: 'kuaishou', '快手': 'kuaishou',
  xhs: 'xiaohongshu', xiaohongshu: 'xiaohongshu', '小红书': 'xiaohongshu',
  bilibili: 'bilibili', bili: 'bilibili', 'b站': 'bilibili', '哔哩哔哩': 'bilibili',
  wechat_channels: 'wechat_channels', wechat: 'wechat_channels',
  weixin: 'wechat_channels', '视频号': 'wechat_channels', '微信视频号': 'wechat_channels',
};
const DEFAULT_ENDPOINT = 'https://tokenlink.woa.com/openapi/v1/chat/completions';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function fail(message, status = 400) {
  return json({ error: message }, status);
}

function cleanString(value, maxLength) {
  return String(value == null ? '' : value).trim().slice(0, maxLength);
}

function normalizeSource(source) {
  const value = cleanString(source, 40).toLowerCase();
  return SOURCE_ALIASES[value] || PLATFORM_IDS[0];
}

function detectPlatformFromUrl(url) {
  const text = cleanString(url, 500).toLowerCase();
  for (const platform of PLATFORMS) {
    if (platform.hosts.some(host => text.includes(host))) return platform;
  }
  return null;
}

function maskKey(key) {
  if (!key) return '未配置';
  return key.slice(0, 3) + '***' + key.slice(-4) + '(len=' + key.length + ')';
}

function validHttpUrl(value) {
  const text = cleanString(value, 500);
  if (!text) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch (error) {
    return '';
  }
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseMetaTags(html) {
  const metas = {};
  const tagRegex = /<meta\s+([^>]+)>/gi;
  let tagMatch;
  while ((tagMatch = tagRegex.exec(html)) !== null) {
    const attrs = {};
    const attrRegex = /([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(tagMatch[1])) !== null) {
      attrs[attrMatch[1].toLowerCase()] = attrMatch[2] || attrMatch[3] || attrMatch[4] || '';
    }
    const key = String(attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content) metas[key] = decodeEntities(attrs.content);
  }
  return metas;
}

function extractPageContext(html) {
  const metas = parseMetaTags(html);
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = metas['og:title'] || metas['twitter:title'] || metas.title || (titleTag ? decodeEntities(titleTag[1]) : '') || '未知';
  const description = metas['og:description'] || metas['twitter:description'] || metas.description || '未知';
  return ('页面标题：' + cleanString(title, 300) + '\n页面描述：' + cleanString(description, 1000)).slice(0, 3000);
}

async function fetchPageContext(videoUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(videoUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) return '';
    const contentType = String(response.headers.get('content-type') || '');
    if (!contentType.includes('text/html')) return '';
    return extractPageContext(await response.text());
  } catch (error) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function parseModelText(text) {
  const raw = String(text || '').trim();
  try {
    return JSON.parse(raw);
  } catch (error) {
    // 继续尝试从 Markdown 代码块或文本中提取 JSON
  }

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch (error) {
      // 忽略，继续兜底
    }
  }

  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch (error) {
      // 忽略，作为纯文本返回
    }
  }

  return { contentBrief: raw.slice(0, 2000) };
}

function normalizeSuggestions(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const rawTags = Array.isArray(data.tags)
    ? data.tags
    : (Array.isArray(data.authorTags) ? data.authorTags : []);
  const tags = rawTags
    .map(tag => String(tag))
    .filter(tag => ALLOWED_TAGS.includes(tag))
    .slice(0, 3);
  const titles = Array.isArray(data.titles)
    ? data.titles.map(title => cleanString(title, 80)).filter(Boolean).slice(0, 3)
    : [];
  const source = data.source ? normalizeSource(data.source) : '';
  const noteFormat = ['视频', '图文', '图文/视频皆可'].includes(data.noteFormat) ? data.noteFormat : '视频';
  const rating = Number(data.recommendationRating);

  return {
    topicName: cleanString(data.topicName || data.topic_name, 120),
    source,
    noteFormat,
    tags,
    heat: cleanString(data.heat, 30),
    contentBrief: cleanString(data.contentBrief || data.content_brief, 2000),
    adaptation: cleanString(data.adaptation, 500),
    recommendationRating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    titles,
  };
}

export async function onRequestPost({ request, env }) {
  const apiKey = cleanString(env.AI_API_KEY, 300);
  if (!apiKey) return fail('AI 密钥未配置，请在 .dev.vars 或 Pages Secrets 中设置 AI_API_KEY', 500);

  let body;
  try {
    body = await request.json();
  } catch (error) {
    return fail('请求体必须是 JSON', 400);
  }

  const videoUrl = validHttpUrl(body && body.videoUrl);
  if (!videoUrl) return fail('请提供有效的视频链接', 400);

  const pageContext = await fetchPageContext(videoUrl);
  const detectedPlatform = detectPlatformFromUrl(videoUrl);
  const sourceOptions = PLATFORMS.map(item => item.id + '（' + item.label + '）').join('、');
  const system = '你是和平精英多平台热点内容分析助手。请只输出 JSON，不要输出 Markdown 或解释文字。'
    + 'JSON 字段：topicName（字符串，热点话题）、source（字符串，只能是 ' + sourceOptions + ' 中的一个）、'
    + 'noteFormat（字符串，只能是 视频、图文、图文/视频皆可）、tags（数组，只能从给定标签列表中选 1 到 3 个）、'
    + 'heat（字符串，热度预估）、contentBrief（字符串，3 行，每行“方向：具体做法”）、'
    + 'adaptation（字符串，60 字以内）、recommendationRating（1 到 5 的整数）、titles（数组，1 到 3 个标题建议）。'
    + '如果无法直接看到视频画面，请基于链接和页面可见信息做合理推断。';
  const user = [
    '视频链接：' + videoUrl,
    '页面可见信息：' + (pageContext || '未能抓取到页面文本，请仅基于链接进行合理推断'),
    '可选平台：' + sourceOptions,
    '从链接判断，该内容来自：' + (detectedPlatform ? detectedPlatform.label + '（source=' + detectedPlatform.id + '）' : '未能识别，请根据链接判断'),
    '可选标签列表：' + ALLOWED_TAGS.join('、'),
    '请分析该视频对应的和平精英热点，并自动填写整张上传表单。',
  ].join('\n');

  const endpoint = cleanString(env.AI_API_URL, 300) || DEFAULT_ENDPOINT;
  const model = cleanString(env.AI_MODEL, 60) || 'hy4';

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        stream: false,
      }),
    });

    const text = await upstream.text();
    if (!upstream.ok) {
      return fail(
        'AI 服务返回 ' + upstream.status
          + '（密钥=' + maskKey(apiKey) + '，端点=' + endpoint + '）：'
          + text.slice(0, 200),
        502,
      );
    }

    const payload = parseModelText(text);
    const choice = payload && Array.isArray(payload.choices) ? payload.choices[0] : null;
    const content = choice && choice.message ? choice.message.content : (payload && payload.content ? payload.content : '');

    const suggestions = normalizeSuggestions(parseModelText(content));
    if (!suggestions.source && detectedPlatform) suggestions.source = detectedPlatform.id;

    return json({
      suggestions,
      pageContextFetched: Boolean(pageContext),
    });
  } catch (error) {
    return fail('AI 分析失败：' + (error && error.message ? error.message : '未知错误'), 502);
  }
}

export async function onRequest() {
  return fail('方法不允许', 405);
}
