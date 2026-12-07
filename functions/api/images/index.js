const ALLOWED_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const MAX_FILES = 10;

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

function publicUrl(env, key) {
  const base = String(env.IMAGES_PUBLIC_BASE || '').trim().replace(/\/+$/, '');
  return base ? base + '/' + key : '/api/images/' + encodeURIComponent(key);
}

export async function onRequestPost({ request, env }) {
  if (!env.BUCKET) return fail('R2 存储桶尚未绑定', 500);

  let formData;
  try {
    formData = await request.formData();
  } catch (error) {
    return fail('请以 multipart/form-data 格式上传图片', 400);
  }

  const files = formData.getAll('images').filter(file => file && typeof file.arrayBuffer === 'function' && file.size > 0);
  if (files.length === 0) return fail('请选择要上传的图片', 400);
  if (files.length > MAX_FILES) return fail('单次最多上传 ' + MAX_FILES + ' 张图片', 400);

  const images = [];
  const uploadedAt = new Date().toISOString();

  for (const file of files) {
    const ext = ALLOWED_TYPES[file.type];
    if (!ext) return fail('仅支持 JPG / PNG / WEBP / GIF 图片', 400);

    const key = 'hotspot-' + uploadedAt.slice(0, 10).replace(/-/g, '') + '-' + crypto.randomUUID() + '.' + ext;
    const buffer = await file.arrayBuffer();

    try {
      await env.BUCKET.put(key, buffer, {
        httpMetadata: { contentType: file.type },
        customMetadata: { uploadedAt },
      });
    } catch (error) {
      return fail('图片写入失败：' + (error && error.message ? error.message : '未知错误'), 500);
    }

    images.push({
      id: 'img-' + crypto.randomUUID(),
      key,
      url: publicUrl(env, key),
    });
  }

  return json({ images }, 201);
}

export async function onRequest() {
  return fail('方法不允许', 405);
}
