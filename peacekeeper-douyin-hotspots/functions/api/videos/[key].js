function fail(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function parseRange(header) {
  const match = String(header || '').match(/^bytes=(\d+)-(\d*)$/);
  if (!match) return null;
  const offset = Number(match[1]);
  const end = match[2] ? Number(match[2]) : null;
  if (!Number.isFinite(offset) || offset < 0) return null;
  if (end != null && (!Number.isFinite(end) || end < offset)) return null;
  return {
    offset,
    length: end != null ? end - offset + 1 : undefined,
    requestedEnd: end,
  };
}

export async function onRequestGet({ params, env, request }) {
  if (!env.BUCKET) return fail('R2 存储桶尚未绑定', 500);

  let key;
  try {
    key = decodeURIComponent(params.key || '');
  } catch (error) {
    return fail('视频地址无效', 400);
  }
  if (!key || key.includes('/') || key.includes('..')) {
    return fail('视频地址无效', 400);
  }

  const range = parseRange(request.headers.get('Range'));
  const rangeOption = range
    ? (range.length != null
        ? { offset: range.offset, length: range.length }
        : { offset: range.offset })
    : undefined;

  try {
    const object = await env.BUCKET.get(key, range ? { range: rangeOption } : undefined);
    if (!object) return fail('视频不存在', 404);

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('Content-Type', object.httpMetadata && object.httpMetadata.contentType
      ? object.httpMetadata.contentType
      : 'video/mp4');
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');

    let status = 200;
    if (range) {
      const lastByte = range.requestedEnd != null ? range.requestedEnd : (range.offset + object.size - 1);
      headers.set('Content-Range', 'bytes ' + range.offset + '-' + lastByte + '/' + object.size);
      headers.set('Content-Length', String(object.size));
      status = 206;
    }

    return new Response(object.body, { status, headers });
  } catch (error) {
    return fail('读取视频失败：' + (error && error.message ? error.message : '未知错误'), 500);
  }
}
