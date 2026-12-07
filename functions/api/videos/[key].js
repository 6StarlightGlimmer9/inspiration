import { fail, readMedia, parseRange } from '../../../media-store.js';

export async function onRequestGet({ params, env, request }) {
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
  const length = range
    ? (range.end == null ? undefined : range.end - range.offset + 1)
    : undefined;

  try {
    const media = await readMedia(env, key, range ? range.offset : 0, length);
    if (!media || media.meta.kind !== 'video') return fail('视频不存在', 404);

    if (range && range.offset >= media.total) {
      const headers = new Headers();
      headers.set('Content-Range', 'bytes */' + media.total);
      return new Response(null, { status: 416, headers });
    }

    const headers = new Headers();
    headers.set('Content-Type', media.meta.mime || 'video/mp4');
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');

    let status = 200;
    if (range) {
      headers.set('Content-Range', 'bytes ' + media.start + '-' + (media.end - 1) + '/' + media.total);
      headers.set('Content-Length', String(media.bytes.length));
      status = 206;
    }

    return new Response(media.bytes, { status, headers });
  } catch (error) {
    return fail('读取视频失败：' + (error && error.message ? error.message : '未知错误'), 500);
  }
}
