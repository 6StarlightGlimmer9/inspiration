import { mediaKeyFromUrl, deleteMedia } from '../../../media-store.js';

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

const PLATFORM_IDS = ['douyin', 'kuaishou', 'xiaohongshu', 'bilibili', 'wechat_channels'];
const SOURCE_ALIASES = {
  hot: 'douyin', hotlist: 'douyin', '热榜': 'douyin',
  video: 'douyin', '视频': 'douyin', douyin: 'douyin', '抖音': 'douyin',
  kuaishou: 'kuaishou', '快手': 'kuaishou',
  xhs: 'xiaohongshu', xiaohongshu: 'xiaohongshu', '小红书': 'xiaohongshu',
  bilibili: 'bilibili', bili: 'bilibili', 'b站': 'bilibili', '哔哩哔哩': 'bilibili',
  wechat_channels: 'wechat_channels', wechat: 'wechat_channels',
  weixin: 'wechat_channels', '视频号': 'wechat_channels', '微信视频号': 'wechat_channels',
};

function normalizeSource(source) {
  const value = cleanString(source, 40).toLowerCase();
  return SOURCE_ALIASES[value] || PLATFORM_IDS[0];
}

function cleanList(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .map(item => cleanString(item, maxLength))
    .filter(Boolean))]
    .slice(0, maxItems);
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

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function todayString() {
  return new Date().toISOString().slice(0, 10);
}

function formatDateLabel(date) {
  const match = String(date || '').match(/(\d+)-(\d+)-(\d+)/);
  return match ? parseInt(match[2], 10) + '月' + parseInt(match[3], 10) + '日' : String(date || '');
}

function rowToTopic(row) {
  return {
    id: row.id,
    topicName: row.topic_name,
    source: normalizeSource(row.source),
    noteFormat: row.note_format,
    date: row.date,
    dateLabel: formatDateLabel(row.date),
    heat: row.heat || '',
    authorTags: parseJsonArray(row.tags_json).map(tag => String(tag)).filter(Boolean),
    recommendationRating: row.recommendation_rating == null ? null : Number(row.recommendation_rating),
    contentBrief: row.content_brief || '',
    adaptation: row.adaptation || '',
    videoUrl: row.video_url || '',
    refLinks: parseJsonArray(row.ref_links_json).map(link => String(link)).filter(Boolean),
    images: parseJsonArray(row.images_json)
      .filter(image => image && image.url)
      .map(image => ({
        id: String(image.id || ''),
        url: String(image.url),
        thumbUrl: String(image.thumbUrl || ''),
      })),
    videoFiles: parseJsonArray(row.video_files_json)
      .filter(video => video && video.url)
      .map(video => ({ id: String(video.id || ''), url: String(video.url) })),
    priorityRank: row.priority_rank == null ? null : Number(row.priority_rank),
    priorityReason: row.priority_reason || '',
    refData: row.ref_data || '',
  };
}

export async function onRequestGet({ env }) {
  if (!env.DB) return fail('D1 数据库尚未绑定', 500);

  try {
    const result = await env.DB
      .prepare('SELECT * FROM topics ORDER BY date DESC, created_at DESC')
      .all();
    const topics = (result.results || []).map(rowToTopic);
    const meta = await env.DB
      .prepare('SELECT MAX(updated_at) AS updated_at FROM topics')
      .first();
    const lastUpdated = meta && meta.updated_at ? meta.updated_at : '';

    return json({
      topics,
      totalTopics: topics.length,
      allAuthorTags: [...new Set(topics.flatMap(topic => topic.authorTags))],
      lastUpdated,
    });
  } catch (error) {
    return fail('读取热点失败：' + (error && error.message ? error.message : '未知错误'), 500);
  }
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return fail('D1 数据库尚未绑定', 500);

  let body;
  try {
    body = await request.json();
  } catch (error) {
    return fail('请求体必须是 JSON', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return fail('请求体格式不正确', 400);
  }

  const topicName = cleanString(body.topicName, 120);
  if (!topicName) return fail('热点话题不能为空', 400);

  const source = normalizeSource(body.source);
  const noteFormat = ['视频', '图文', '图文/视频皆可'].includes(body.noteFormat)
    ? body.noteFormat
    : '图文/视频皆可';
  const dateValue = cleanString(body.date, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : todayString();
  const heat = cleanString(body.heat, 30);
  const authorTags = cleanList(body.authorTags, 12, 30);
  const contentBrief = cleanString(body.contentBrief, 2000);
  const adaptation = cleanString(body.adaptation, 500);

  const rawVideoUrl = cleanString(body.videoUrl, 500);
  const videoUrl = validHttpUrl(rawVideoUrl);
  if (rawVideoUrl && !videoUrl) return fail('视频链接必须是有效的 http/https 地址', 400);

  const refLinks = cleanList(body.refLinks, 20, 500).map(validHttpUrl).filter(Boolean);
  const images = Array.isArray(body.images)
    ? body.images.slice(0, 10).map(image => ({
        id: cleanString(image && image.id, 80),
        url: cleanString(image && image.url, 500),
        thumbUrl: cleanString(image && image.thumbUrl, 500),
      })).filter(image => image.url)
    : [];
  const videoFiles = Array.isArray(body.videoFiles)
    ? body.videoFiles.slice(0, 5).map(video => ({
        id: cleanString(video && video.id, 80),
        url: cleanString(video && video.url, 500),
      })).filter(video => video.url)
    : [];

  const rating = Number(body.recommendationRating);
  const recommendationRating = Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;

  const id = 'hp-' + crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await env.DB.prepare(`
      INSERT INTO topics (
        id, topic_name, source, note_format, date, heat,
        tags_json, recommendation_rating, content_brief, adaptation,
        video_url, ref_links_json, images_json, video_files_json, priority_rank,
        priority_reason, ref_data, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      topicName,
      source,
      noteFormat,
      date,
      heat,
      JSON.stringify(authorTags),
      recommendationRating,
      contentBrief,
      adaptation,
      videoUrl,
      JSON.stringify(refLinks),
      JSON.stringify(images),
      JSON.stringify(videoFiles),
      null,
      '',
      '',
      now,
      now
    ).run();

    const topic = rowToTopic({
      id,
      topic_name: topicName,
      source,
      note_format: noteFormat,
      date,
      heat,
      tags_json: JSON.stringify(authorTags),
      recommendation_rating: recommendationRating,
      content_brief: contentBrief,
      adaptation,
      video_url: videoUrl,
      ref_links_json: JSON.stringify(refLinks),
      images_json: JSON.stringify(images),
      video_files_json: JSON.stringify(videoFiles),
      priority_rank: null,
      priority_reason: '',
      ref_data: '',
    });

    return json({ topic }, 201);
  } catch (error) {
    return fail('发布热点失败：' + (error && error.message ? error.message : '未知错误'), 500);
  }
}

function collectMediaKeys(rows) {
  const keys = [];
  rows.forEach(row => {
    parseJsonArray(row.images_json).forEach(image => {
      if (!image) return;
      if (image.url) keys.push(mediaKeyFromUrl(image.url));
      if (image.thumbUrl) keys.push(mediaKeyFromUrl(image.thumbUrl));
    });
  });
  return keys;
}

export async function onRequestDelete({ request, env }) {
  if (!env.DB) return fail('D1 数据库尚未绑定', 500);

  let body;
  try {
    body = await request.json();
  } catch (error) {
    return fail('请求体必须是 JSON', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return fail('请求体格式不正确', 400);
  }

  const id = cleanString(body.id, 120);
  const date = cleanString(body.date, 10);
  if (!id && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return fail('请提供热点 id 或有效日期', 400);
  }

  try {
    const statement = id
      ? env.DB.prepare('SELECT id, images_json FROM topics WHERE id = ?').bind(id)
      : env.DB.prepare('SELECT id, images_json FROM topics WHERE date = ?').bind(date);
    const result = await statement.all();
    const rows = result.results || [];
    if (rows.length === 0) return fail('没有找到要删除的热点', 404);

    await env.DB.batch(rows.map(row =>
      env.DB.prepare('DELETE FROM topics WHERE id = ?').bind(row.id)
    ));
    try {
      await deleteMedia(env, collectMediaKeys(rows));
    } catch (mediaError) {
      // 图片清理失败不影响热点删除结果
    }

    return json({ deleted: rows.length, ids: rows.map(row => row.id) });
  } catch (error) {
    return fail('删除失败：' + (error && error.message ? error.message : '未知错误'), 500);
  }
}

export async function onRequest() {
  return fail('方法不允许', 405);
}
