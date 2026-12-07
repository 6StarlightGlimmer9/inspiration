const ALLOWED_TYPES = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/mpeg': 'mpg',
};
const MAX_FILES = 5;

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

function extensionFor(file) {
  if (ALLOWED_TYPES[file.type]) return ALLOWED_TYPES[file.type];
  if (!String(file.type || '').startsWith('video/')) return '';
  return String(file.type).split('/')[1].replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
}

function publicUrl(env, key) {
  const base = String(env.VIDEOS_PUBLIC_BASE || '').trim().replace(/\/+$/, '');
  return base ? base + '/' + key : '/api/videos/' + encodeURIComponent(key);
}

export async function onRequestPost({ request, env }) {
  if (!env.BUCKET) return fail('R2 存储桶尚未绑定', 500);

  let formData;
  try {
    formData = await request.formData();
  } catch (error) {
    return fail('请以 multipart/form-data 格式上传视频', 400);
  }

  const files = formData.getAll('videos').filter(file => file && typeof file.arrayBuffer === 'function' && file.size > 0);
  if (files.length === 0) return fail('请选择要上传的视频', 400);
  if (files.length > MAX_FILES) return fail('单次最多上传 ' + MAX_FILES + ' 段视频', 400);

  const videos = [];
  const uploadedAt = new Date().toISOString();

  for (const file of files) {
    const ext = extensionFor(file);
    if (!ext) return fail('仅支持视频文件', 400);

    const key = 'video-' + uploadedAt.slice(0, 10).replace(/-/g, '') + '-' + crypto.randomUUID() + '.' + ext;
    const buffer = await file.arrayBuffer();

    try {
      await env.BUCKET.put(key, buffer, {
        httpMetadata: { contentType: file.type || 'video/mp4' },
        customMetadata: { uploadedAt },
      });
    } catch (error) {
      return fail('视频写入失败：' + (error && error.message ? error.message : '未知错误'), 500);
    }

    videos.push({
      id: 'vid-' + crypto.randomUUID(),
      key,
      url: publicUrl(env, key),
    });
  }

  return json({ videos }, 201);
}

export async function onRequest() {
  return fail('方法不允许', 405);
}
