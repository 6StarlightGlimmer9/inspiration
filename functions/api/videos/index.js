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

export async function onRequest() {
  return fail('视频上传功能已关闭，请改用视频链接', 410);
}
