import { fail, readMedia } from '../../../media-store.js';

export async function onRequestGet({ params, env }) {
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
    const media = await readMedia(env, key);
    if (!media || !['image', 'image_thumb'].includes(media.meta.kind)) return fail('图片不存在', 404);

    const headers = new Headers();
    headers.set('Content-Type', media.meta.mime || 'application/octet-stream');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');

    return new Response(media.bytes, { headers });
  } catch (error) {
    return fail('读取图片失败：' + (error && error.message ? error.message : '未知错误'), 500);
  }
}
