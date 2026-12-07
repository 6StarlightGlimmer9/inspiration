import { json, fail, makeKey, saveMedia, MAX_FILE_BYTES } from '../../../media-store.js';

const ALLOWED_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const MAX_FILES = 10;

export async function onRequestPost({ request, env }) {
  let formData;
  try {
    formData = await request.formData();
  } catch (error) {
    return fail('请以 multipart/form-data 格式上传图片', 400);
  }

  const files = formData.getAll('images').filter(file => file && typeof file.arrayBuffer === 'function' && file.size > 0);
  if (files.length === 0) return fail('请选择要上传的图片', 400);
  if (files.length > MAX_FILES) return fail('单次最多上传 ' + MAX_FILES + ' 张图片', 400);

  const thumbFiles = formData.getAll('thumbs');
  const useThumbs = thumbFiles.length === files.length;
  const images = [];

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const ext = ALLOWED_TYPES[file.type];
    if (!ext) return fail('仅支持 JPG / PNG / WEBP / GIF 图片', 400);

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > MAX_FILE_BYTES) return fail('单张图片不能超过 10 MB', 413);

    const key = makeKey('image', ext);
    try {
      await saveMedia(env, { key, kind: 'image', mime: file.type, name: file.name || '', bytes });
    } catch (error) {
      return fail('图片写入失败：' + (error && error.message ? error.message : '未知错误'), 500);
    }

    const url = '/api/images/' + encodeURIComponent(key);
    let thumbUrl = url;
    const thumbFile = useThumbs ? thumbFiles[i] : null;

    if (thumbFile && typeof thumbFile.arrayBuffer === 'function' && thumbFile.size > 0) {
      const thumbBytes = new Uint8Array(await thumbFile.arrayBuffer());
      if (thumbBytes.length > 0 && thumbBytes.length <= MAX_FILE_BYTES) {
        const thumbKey = makeKey('image_thumb', 'webp');
        try {
          await saveMedia(env, {
            key: thumbKey,
            kind: 'image_thumb',
            mime: thumbFile.type || 'image/webp',
            name: 'thumbnail',
            bytes: thumbBytes,
          });
          thumbUrl = '/api/images/' + encodeURIComponent(thumbKey);
        } catch (error) {
          // 缩略图写入失败不影响原图
        }
      }
    }

    images.push({
      id: key,
      key,
      url,
      thumbUrl,
    });
  }

  return json({ images }, 201);
}

export async function onRequest() {
  return fail('方法不允许', 405);
}
