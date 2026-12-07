import { json, fail, makeKey, saveMedia, MAX_FILE_BYTES } from '../../../media-store.js';

const ALLOWED_TYPES = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/mpeg': 'mpg',
};
const MAX_FILES = 5;

function extensionFor(file) {
  if (ALLOWED_TYPES[file.type]) return ALLOWED_TYPES[file.type];
  if (!String(file.type || '').startsWith('video/')) return '';
  return String(file.type).split('/')[1].replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
}

export async function onRequestPost({ request, env }) {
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

  for (const file of files) {
    const ext = extensionFor(file);
    if (!ext) return fail('仅支持视频文件', 400);

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > MAX_FILE_BYTES) return fail('单个视频不能超过 10 MB', 413);

    const key = makeKey('video', ext);
    try {
      await saveMedia(env, { key, kind: 'video', mime: file.type || 'video/mp4', name: file.name || '', bytes });
    } catch (error) {
      return fail('视频写入失败：' + (error && error.message ? error.message : '未知错误'), 500);
    }

    videos.push({
      id: key,
      key,
      url: '/api/videos/' + encodeURIComponent(key),
    });
  }

  return json({ videos }, 201);
}

export async function onRequest() {
  return fail('方法不允许', 405);
}
