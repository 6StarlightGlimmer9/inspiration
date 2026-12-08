/* 和平精英 · 热点话题分析 —— 云服务适配器
 * 使用 WorkBuddy Cloud SDK 直连云数据库；AI 由本服务 /api/ai 服务端代理。
 * publicConfig 来自云服务激活结果；publishableKey 本身无权限，服务端强制 Origin 匹配。
 */
(function () {
  'use strict';

  var CFG = {
    endpoint: 'https://peacekeeper-hotspots.app-tencent.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_j24ibIZXfDkUMd5XJGg2P2_D9C542LA7rpPiiVXkY774RgH7AfGknU7',
  };

  var TABLE = 'hotspot_topics';
  var ALLOWED_TAGS = ['搞笑', '整活', '攻略', '教程', '测评', '实况', '资讯', '剧情', '剪辑', '灵感', '其他'];
  var PLATFORMS = [
    { id: 'douyin', label: '抖音', hosts: ['douyin.com'] },
    { id: 'kuaishou', label: '快手', hosts: ['kuaishou.com'] },
    { id: 'xiaohongshu', label: '小红书', hosts: ['xiaohongshu.com', 'xhslink.com'] },
    { id: 'bilibili', label: 'B站', hosts: ['bilibili.com', 'b23.tv'] },
    { id: 'wechat_channels', label: '微信视频号', hosts: ['weixin.qq.com'] },
  ];
  var SOURCE_ALIASES = {
    douyin: 'douyin', '抖音': 'douyin', hot: 'douyin', video: 'douyin',
    kuaishou: 'kuaishou', '快手': 'kuaishou',
    xhs: 'xiaohongshu', xiaohongshu: 'xiaohongshu', '小红书': 'xiaohongshu',
    bilibili: 'bilibili', bili: 'bilibili', 'b站': 'bilibili',
    wechat_channels: 'wechat_channels', wechat: 'wechat_channels', '视频号': 'wechat_channels',
  };

  // 预设提示词：按团队常用结构分析视频，输出话题、热度数字与创作方向；不生成跨品类结合建议。
  var AI_ANALYZE_EXAMPLE = {
    topicName: '新宿决战雨爱版二创走红',
    heat: '1800w',
    contentBrief: '【核心创作思路】👇\n把《雨爱》副歌与新宿决战高燃片段做情绪化混剪，卡点强、反差大，适合围绕“燃/虐/怀旧”做情绪向短视频。\n\n【内容创作方向建议】💡\n方向一：高燃卡点向\n按副歌鼓点切新宿决战高光镜头，前3秒先放最强爆炸画面，再倒叙铺垫冲突，结尾回到角色对视定格。\n方向二：情绪虐向\n截取角色告别片段配《雨爱》歌词，用慢放与字幕强化遗憾感，结尾抛“你最意难平的角色是谁”。\n方向三：二创盘点向\n整理“新宿决战”系列名场面，用同一 BGM 串联不同版本，做对比向合集。\n方向四：梗图吐槽向\n截取夸张表情与台词做表情包式切片，配热门评论文案，引导粉丝二创接龙。\n🔗参考视频：https://www.bilibili.com/video/BV1QC3G6DEKX',
  };
  var AI_ANALYZE_SYSTEM_PROMPT = [
    '你是热点视频分析助手。任务：只分析给定链接对应的公开视频本身，按团队常用结构产出可直接填写到热点表单的结果。不要输出任何跨品类改编或结合建议。',
    '',
    '【硬性输出要求】',
    '1. 只输出一个 JSON 对象，字段且仅字段：topicName、heat、contentBrief。不得输出其他字段，不要 Markdown 或解释文字。',
    '2. topicName 必须来自页面标题或描述；heat 只能依据页面可见互动数据推测，并换算成一个具体数字。',
    '3. 页面没有公开互动数据时，给出一个保守的具体估值（如「10w」），并在 contentBrief 中说明数据未公开；不要写「待核验」这类空话。',
    '',
    '【字段规范】',
    'topicName：字符串，8-24 字中文热点话题名，直接概括视频标题或主题，具体、有传播感，不带书名号。',
    'heat：字符串，一个具体热度估值，格式为数字+w，例如「1800w」「32w」「1.2w」；优先按播放量换算，缺失时按点赞/收藏/分享综合估算，不超过 20 字。',
    'contentBrief：字符串，严格按照下面两段式结构输出，不要输出 Markdown 代码块：',
    '  【核心创作思路】👇',
    '  一段话概括视频核心主题、看点与可延展的内容方向。',
    '  空一行后接【内容创作方向建议】💡',
    '  方向一：xxx向 —— 2-4 句具体做法，针对视频看点给出可执行建议；',
    '  方向二：xxx向 —— 2-4 句具体做法；',
    '  方向三：xxx向 —— 2-4 句具体做法；',
    '  方向四：xxx向 —— 2-4 句具体做法。',
    '  最后一行写「🔗参考视频：」加本次提供的视频链接；不要编造其他参考视频链接。',
    '',
    '【判断优先级】',
    '1. 优先使用「页面可见信息」中的标题、描述、关键词和互动数据。',
    '2. 页面文本不足时，可结合链接平台与常见内容类型给出谨慎草案，但 topicName 不得脱离页面标题。',
    '3. 方向建议只围绕视频本身，不引入其他游戏或其他品类。',
    '4. 只输出上述 3 个字段，不要输出 source/noteFormat/tags/adaptation/titles。',
    '',
    '【示例】',
    '输入：https://www.bilibili.com/video/BV1QC3G6DEKX  页面信息：页面标题「「新宿决战」雨爱版」；播放量约 1800万',
    '输出：' + JSON.stringify(AI_ANALYZE_EXAMPLE),
  ].join('\n');

  if (typeof WorkBuddyCloud === 'undefined') {
    window.CloudAdapter = { unavailable: true, reason: '云服务 SDK 未加载' };
    return;
  }

  var cloud;
  try {
    cloud = WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: CFG.endpoint,
      oauthRelayBaseUrl: CFG.oauthRelayBaseUrl,
      publishableKey: CFG.publishableKey,
    });
  } catch (error) {
    window.CloudAdapter = { unavailable: true, reason: error && error.message ? error.message : '云服务初始化失败' };
    return;
  }

  function clean(value, max) { return String(value == null ? '' : value).trim().slice(0, max); }
  function parseArray(value) {
    try {
      var parsed = JSON.parse(value || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) { return []; }
  }
  function normalizeTags(input) {
    var list = Array.isArray(input) ? input : [];
    var result = [];
    list.forEach(function (tag) {
      var value = clean(tag, 30);
      if (ALLOWED_TAGS.indexOf(value) >= 0 && result.indexOf(value) < 0) result.push(value);
    });
    return result;
  }
  function normalizeSource(source) {
    var v = clean(source, 40).toLowerCase();
    var latin = v.match(/[a-z_]+/);
    if (latin && SOURCE_ALIASES[latin[0]]) return SOURCE_ALIASES[latin[0]];
    return SOURCE_ALIASES[v] || 'douyin';
  }
  function dateLabel(date) {
    var m = String(date || '').match(/(\d+)-(\d+)-(\d+)/);
    return m ? parseInt(m[2], 10) + '月' + parseInt(m[3], 10) + '日' : String(date || '');
  }
  function today() {
    var d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }
  function validUrl(value) {
    var t = clean(value, 500);
    if (!t) return '';
    try {
      var u = new URL(t);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
    } catch (error) { return ''; }
  }

  async function fetchLinkContext(url) {
    try {
      var response = await fetch('/api/link-context?url=' + encodeURIComponent(url), { cache: 'no-store' });
      if (!response.ok) return '';
      var data = await response.json();
      return data && data.fetched ? String(data.context || '') : '';
    } catch (error) {
      return '';
    }
  }

  function rowToTopic(row) {
    var d = String(row.date || today()).slice(0, 10);
    return {
      id: row.id,
      topicName: row.topic_name || '',
      source: normalizeSource(row.source),
      noteFormat: row.note_format || '图文/视频皆可',
      date: d,
      dateLabel: row.date_label || dateLabel(d),
      heat: row.heat || '',
      authorTags: normalizeTags(parseArray(row.tags_json)),
      recommendationRating: Number(row.recommendation_rating) >= 1 && Number(row.recommendation_rating) <= 5 ? Number(row.recommendation_rating) : null,
      priorityRank: Number(row.priority_rank) > 0 ? Number(row.priority_rank) : null,
      priorityReason: String(row.priority_reason || ''),
      contentBrief: row.content_brief || '',
      adaptation: row.adaptation || '',
      videoUrl: validUrl(row.video_url),
      refLinks: parseArray(row.ref_links_json).map(String).filter(Boolean),
      images: parseArray(row.images_json).filter(function (i) { return i && i.url; }).map(function (i) {
        return { id: String(i.id || ''), url: String(i.url), thumbUrl: String(i.thumbUrl || '') };
      }),
      videoFiles: [],
      refData: '',
      createdAt: row.created_at || '',
      updatedAt: row.updated_at || '',
    };
  }

  function topicToRow(payload) {
    var dateValue = clean(payload.date, 10);
    var d = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : today();
    var now = new Date().toISOString();
    var tags = normalizeTags(payload.authorTags).slice(0, 12);
    var refs = Array.isArray(payload.refLinks)
      ? [...new Set(payload.refLinks.map(function (l) { return validUrl(l); }).filter(Boolean))].slice(0, 20)
      : [];
    var images = Array.isArray(payload.images)
      ? payload.images.slice(0, 10).map(function (img) {
          return {
            id: clean(img && img.id, 80),
            url: clean(img && img.url, 8000000),
            thumbUrl: clean(img && img.thumbUrl, 8000000),
          };
        }).filter(function (img) { return img.url; })
      : [];
    var rating = Number(payload.recommendationRating);
    var recommendationRating = Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
    var rank = Number(payload.priorityRank);
    var priorityRank = Number.isInteger(rank) && rank > 0 ? rank : null;
    return {
      id: 'hp-' + (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2)),
      topic_name: clean(payload.topicName, 120),
      source: normalizeSource(payload.source),
      note_format: ['视频', '图文', '图文/视频皆可'].indexOf(payload.noteFormat) >= 0 ? payload.noteFormat : '图文/视频皆可',
      date: d,
      heat: clean(payload.heat, 30),
      tags_json: JSON.stringify(tags),
      recommendation_rating: recommendationRating,
      priority_rank: priorityRank,
      priority_reason: clean(payload.priorityReason, 500),
      content_brief: clean(payload.contentBrief, 2000),
      adaptation: clean(payload.adaptation, 500),
      video_url: validUrl(payload.videoUrl),
      ref_links_json: JSON.stringify(refs),
      images_json: JSON.stringify(images),
      created_at: now,
      updated_at: now,
    };
  }

  async function getTopics() {
    var res = await cloud.database.from(TABLE)
      .select('*')
      .order('date', { ascending: false })
      .order('created_at', { ascending: false });
    if (res.error) throw new Error(res.error.message || '读取热点失败');
    var rows = res.data || [];
    var topics = rows.map(rowToTopic);
    var lastUpdated = '';
    rows.forEach(function (r) {
      if (r.updated_at && r.updated_at > lastUpdated) lastUpdated = r.updated_at;
    });
    var tags = [];
    topics.forEach(function (t) {
      t.authorTags.forEach(function (tag) { if (tags.indexOf(tag) < 0) tags.push(tag); });
    });
    return {
      topics: topics,
      totalTopics: topics.length,
      allAuthorTags: tags,
      lastUpdated: lastUpdated,
    };
  }

  async function postTopic(payload) {
    var row = topicToRow(payload);
    var res = await cloud.database.from(TABLE).insert(row).select();
    if (res.error) throw new Error(res.error.message || '发布热点失败');
    return rowToTopic((res.data && res.data[0]) || row);
  }

  async function updateTopic(payload) {
    var id = clean(payload && payload.id, 120);
    if (!id) throw new Error('请提供要更新的热点 id');
    var row = topicToRow(payload);
    delete row.id;
    row.created_at = clean(payload && payload.createdAt, 40) || row.created_at;
    var res = await cloud.database.from(TABLE).update(row).eq('id', id);
    if (res && res.error) throw new Error(res.error.message || '更新热点失败');
    return rowToTopic(Object.assign({ id: id }, row));
  }

  async function deleteTopic(payload) {
    var query = cloud.database.from(TABLE).delete();
    if (payload.id) query = query.eq('id', clean(payload.id, 120));
    else if (payload.date) query = query.eq('date', clean(payload.date, 10));
    else throw new Error('请提供热点 id 或有效日期');
    var res = await query.select();
    if (res.error) throw new Error(res.error.message || '删除失败');
    return (res.data || []).length;
  }

  function compareRows(a, b) {
    return String(b.date || '').localeCompare(String(a.date || ''))
      || String(b.created_at || '').localeCompare(String(a.created_at || ''))
      || String(a.id || '').localeCompare(String(b.id || ''));
  }

  async function moveTopic(payload) {
    var id = clean(payload && payload.id, 120);
    var delta = payload && payload.direction === 'up' ? -1 : (payload && payload.direction === 'down' ? 1 : 0);
    if (!id || !delta) throw new Error('请提供热点 id 和移动方向');

    var res = await cloud.database.from(TABLE)
      .select('*')
      .order('date', { ascending: false })
      .order('created_at', { ascending: false });
    if (res.error) throw new Error(res.error.message || '读取热点排序失败');

    var rows = (res.data || []).slice().sort(compareRows);
    var index = -1;
    for (var i = 0; i < rows.length; i += 1) {
      if (rows[i].id === id) { index = i; break; }
    }
    if (index < 0) throw new Error('没有找到要移动的热点');

    var targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= rows.length || rows[targetIndex].date !== rows[index].date) {
      return { moved: false, reason: delta < 0 ? '已经是当天第一条' : '已经是当天最后一条' };
    }

    var current = rows[index];
    var target = rows[targetIndex];
    var currentTime = String(current.created_at || '');
    var targetTime = String(target.created_at || '');
    var nextCurrentTime = targetTime;
    var nextTargetTime = currentTime;
    if (!nextCurrentTime || !nextTargetTime || nextCurrentTime === nextTargetTime) {
      var base = Date.now();
      var earlier = new Date(base).toISOString();
      var later = new Date(base + 1).toISOString();
      nextCurrentTime = delta < 0 ? later : earlier;
      nextTargetTime = delta < 0 ? earlier : later;
    }

    var now = new Date().toISOString();
    var updateCurrent = await cloud.database.from(TABLE)
      .update({ created_at: nextCurrentTime, updated_at: now })
      .eq('id', current.id);
    if (updateCurrent && updateCurrent.error) throw new Error(updateCurrent.error.message || '移动失败');

    var updateTarget = await cloud.database.from(TABLE)
      .update({ created_at: nextTargetTime, updated_at: now })
      .eq('id', target.id);
    if (updateTarget && updateTarget.error) throw new Error(updateTarget.error.message || '移动失败');

    return { moved: true, id: id, targetId: target.id, direction: delta };
  }

  function fileToDataUrl(file, maxSize, quality) {
    return new Promise(function (resolve) {
      var reader = new FileReader();
      reader.onerror = function () { resolve(''); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { resolve(''); };
        img.onload = function () {
          try {
            var scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
            var canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
            canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/webp', quality));
          } catch (error) { resolve(''); }
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadImages(files) {
    if (!files || !files.length) return [];
    if (files.length > 10) throw new Error('单次最多上传 10 张图片');
    var images = [];
    for (var i = 0; i < files.length; i += 1) {
      var file = files[i];
      var type = String(file.type || '').toLowerCase();
      if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].indexOf(type) < 0) {
        throw new Error('仅支持 JPG / PNG / WEBP / GIF 图片');
      }
      if (file.size > 10 * 1024 * 1024) throw new Error('单张图片不能超过 10 MB');
      var full = await fileToDataUrl(file, 1280, 0.82);
      var thumb = await fileToDataUrl(file, 480, 0.72);
      if (!full) throw new Error('图片处理失败');
      var key = 'img-' + Date.now() + '-' + i;
      images.push({ id: key, url: full, thumbUrl: thumb || full });
    }
    return images;
  }

  function detectPlatform(url) {
    var text = String(url || '').toLowerCase();
    for (var i = 0; i < PLATFORMS.length; i += 1) {
      if (PLATFORMS[i].hosts.some(function (h) { return text.indexOf(h) >= 0; })) return PLATFORMS[i];
    }
    return null;
  }

  function firstObject(parsed) {
    if (Array.isArray(parsed)) {
      for (var i = 0; i < parsed.length; i += 1) {
        if (parsed[i] && typeof parsed[i] === 'object' && !Array.isArray(parsed[i])) return parsed[i];
      }
      return {};
    }
    return parsed && typeof parsed === 'object' ? parsed : {};
  }

  function parseModelJson(text) {
    var raw = String(text || '').trim();
    try { return firstObject(JSON.parse(raw)); } catch (error) { /* continue */ }
    var fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) { try { return firstObject(JSON.parse(fenced[1].trim())); } catch (error) { /* continue */ } }
    var start = raw.indexOf('{');
    var end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) { try { return firstObject(JSON.parse(raw.slice(start, end + 1))); } catch (error) { /* continue */ } }
    var arrStart = raw.indexOf('[');
    var arrEnd = raw.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) { try { return firstObject(JSON.parse(raw.slice(arrStart, arrEnd + 1))); } catch (error) { /* continue */ } }
    return { contentBrief: raw.slice(0, 2000) };
  }

  function normalizeSuggestions(raw) {
    var data = raw && typeof raw === 'object' ? raw : {};
    return {
      topicName: clean(data.topicName || data.topic_name, 120),
      heat: clean(data.heat, 30),
      contentBrief: clean(data.contentBrief || data.content_brief, 2000),
    };
  }

  async function analyzeVideo(videoUrl) {
    var url = validUrl(videoUrl);
    if (!url) throw new Error('请提供有效的视频链接');
    var platform = detectPlatform(url);
    var pageContext = await fetchLinkContext(url);
    var user = [
      '视频链接：' + url,
      '页面可见信息：' + (pageContext || '（未抓取到页面文本，请仅基于链接平台做谨慎草案；不要编造互动数据）'),
      '链接识别到的平台：' + (platform ? platform.id + '（' + platform.label + '）' : '未能识别，请根据链接判断'),
      '请按系统提示只输出 topicName、heat、contentBrief 三个字段。',
    ].join('\n');

    var response;
    try {
      response = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ system: AI_ANALYZE_SYSTEM_PROMPT, user: user }),
      });
    } catch (error) {
      throw new Error('无法连接 AI 服务，请检查服务是否运行');
    }
    if (!response.ok) {
      var detail = '';
      try {
        var errorData = await response.json();
        detail = errorData && errorData.error ? String(errorData.error) : '';
      } catch (parseError) {
        detail = '';
      }
      throw new Error(detail || ('AI 分析失败（HTTP ' + response.status + '）'));
    }
    var result = await response.json().catch(function () { return {}; });
    var answer = String(result.content || '');
    if (!answer.trim()) throw new Error('AI 未返回内容，请重试');
    return {
      suggestions: normalizeSuggestions(parseModelJson(answer)),
      source: platform ? platform.id : '',
      pageContextFetched: Boolean(pageContext),
    };
  }

  window.CloudAdapter = {
    getTopics: getTopics,
    postTopic: postTopic,
    updateTopic: updateTopic,
    deleteTopic: deleteTopic,
    moveTopic: moveTopic,
    uploadImages: uploadImages,
    analyzeVideo: analyzeVideo,
  };
})();
