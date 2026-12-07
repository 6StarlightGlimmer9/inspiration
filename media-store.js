// D1-backed media storage. Each file is split into chunks so no D1 row exceeds
// the 2 MB string/BLOB limit (base64 inflates bytes by ~33%).

export const CHUNK_BYTES = 900000;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function fail(message, status = 400) {
  return json({ error: message }, status);
}

export function bytesToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function makeKey(kind, ext) {
  const prefix = kind === 'image_thumb' ? 'thumb' : (kind === 'image' ? 'img' : 'vid');
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return prefix + '-' + day + '-' + crypto.randomUUID() + '.' + ext;
}

export async function saveMedia(env, { key, kind, mime, name, bytes }) {
  if (!env.DB) throw new Error('D1 数据库尚未绑定');
  if (!bytes || bytes.length === 0) throw new Error('文件内容为空');
  if (bytes.length > MAX_FILE_BYTES) {
    throw new Error('单个文件不能超过 10 MB');
  }

  const chunkCount = Math.ceil(bytes.length / CHUNK_BYTES);
  const createdAt = new Date().toISOString();
  const statements = [
    env.DB.prepare(`
      INSERT INTO media_files
        (key, kind, mime, name, size, chunk_bytes, chunk_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(key, kind, mime, name || '', bytes.length, CHUNK_BYTES, chunkCount, createdAt),
  ];

  for (let seq = 0; seq < chunkCount; seq += 1) {
    const start = seq * CHUNK_BYTES;
    const chunk = bytes.subarray(start, Math.min(bytes.length, start + CHUNK_BYTES));
    statements.push(
      env.DB.prepare('INSERT INTO media_chunks (key, seq, data) VALUES (?, ?, ?)')
        .bind(key, seq, bytesToBase64(chunk)),
    );
  }

  await env.DB.batch(statements);
}

export async function readMedia(env, key, offset = 0, length) {
  if (!env.DB) throw new Error('D1 数据库尚未绑定');

  const meta = await env.DB
    .prepare('SELECT key, kind, mime, name, size, chunk_bytes FROM media_files WHERE key = ?')
    .bind(key)
    .first();
  if (!meta) return null;

  const total = Number(meta.size);
  const chunkBytes = Number(meta.chunk_bytes) || CHUNK_BYTES;
  const start = Math.max(0, Math.min(Number(offset) || 0, total));
  const end = length == null ? total : Math.min(total, start + Number(length));

  if (end <= start) {
    return { meta, bytes: new Uint8Array(0), total, start, end };
  }

  const firstSeq = Math.floor(start / chunkBytes);
  const lastSeq = Math.floor((end - 1) / chunkBytes);
  const result = await env.DB
    .prepare('SELECT seq, data FROM media_chunks WHERE key = ? AND seq >= ? AND seq <= ? ORDER BY seq')
    .bind(key, firstSeq, lastSeq)
    .all();

  const output = new Uint8Array(end - start);
  let cursor = 0;
  let chunkStart = firstSeq * chunkBytes;

  for (const row of result.results || []) {
    const part = base64ToBytes(row.data);
    const partStart = chunkStart;
    const partEnd = partStart + part.length;
    const from = Math.max(start, partStart);
    const to = Math.min(end, partEnd);
    if (to > from) {
      output.set(part.subarray(from - partStart, to - partStart), cursor);
      cursor += to - from;
    }
    chunkStart = partEnd;
  }

  return { meta, bytes: output.subarray(0, cursor), total, start, end };
}

export function mediaKeyFromUrl(url) {
  const match = String(url || '').match(/\/api\/images\/([^?#"']+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export async function deleteMedia(env, keys) {
  if (!env.DB) throw new Error('D1 数据库尚未绑定');
  const list = [...new Set((keys || []).filter(Boolean).map(key => cleanKey(key)))];
  if (list.length === 0) return 0;
  const statements = [];
  list.forEach(key => {
    statements.push(env.DB.prepare('DELETE FROM media_chunks WHERE key = ?').bind(key));
    statements.push(env.DB.prepare('DELETE FROM media_files WHERE key = ?').bind(key));
  });
  await env.DB.batch(statements);
  return list.length;
}

function cleanKey(key) {
  return String(key).trim().slice(0, 300);
}

export function parseRange(header) {
  const match = String(header || '').match(/^bytes=(\d+)-(\d*)$/);
  if (!match) return null;
  const offset = Number(match[1]);
  const end = match[2] ? Number(match[2]) : null;
  if (!Number.isFinite(offset) || offset < 0) return null;
  if (end != null && (!Number.isFinite(end) || end < offset)) return null;
  return { offset, end };
}
