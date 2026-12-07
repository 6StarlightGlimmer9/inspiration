function fail(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export async function onRequestGet({ params, env }) {
  if (!env.BUCKET) return fail('R2 存储桶尚未绑定', 500);

  let key;
  try {
    key = decodeURIComponent(params.key || '');
  } catch (error) {
    return fail('图片地址无效', 400);
  }

  if (!key || key.includes('/') || key.includes('..')) {
    return fail('图片地址无效', 400);
  }

  try {
    const object = await env.BUCKET.get(key);
    if (!object) return fail('图片不存在', 404);

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('Content-Type', object.httpMetadata && object.httpMetadata.contentType
      ? object.httpMetadata.contentType
      : 'application/octet-stream');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');

    return new Response(object.body, { headers });
  } catch (error) {
    return fail('读取图片失败：' + (error && error.message ? error.message : '未知错误'), 500);
  }
}
