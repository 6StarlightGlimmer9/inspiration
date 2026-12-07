(function () {
  'use strict';

  const FIXED_CATS = ['赛季前瞻', '版本解析', '武器测评', '战术攻略', '皮肤外观', '赛事高光', '搞笑整活', '真人实况'];
  const MAX_IMAGES = 10;
  const PLATFORMS = [
    { id: 'douyin', label: '抖音' },
    { id: 'kuaishou', label: '快手' },
    { id: 'xiaohongshu', label: '小红书' },
    { id: 'bilibili', label: 'B站' },
    { id: 'wechat_channels', label: '微信视频号' },
  ];
  const PLATFORM_IDS = PLATFORMS.map(item => item.id);
  const SOURCE_ALIASES = {
    hot: 'douyin', hotlist: 'douyin', '热榜': 'douyin',
    video: 'douyin', '视频': 'douyin', douyin: 'douyin', '抖音': 'douyin',
    kuaishou: 'kuaishou', '快手': 'kuaishou',
    xhs: 'xiaohongshu', xiaohongshu: 'xiaohongshu', '小红书': 'xiaohongshu',
    bilibili: 'bilibili', bili: 'bilibili', 'b站': 'bilibili', '哔哩哔哩': 'bilibili',
    wechat_channels: 'wechat_channels', wechat: 'wechat_channels',
    weixin: 'wechat_channels', '视频号': 'wechat_channels', '微信视频号': 'wechat_channels',
  };
  const SVG = {
    img: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
    vid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2m-9 0l1 14h8l1-14"/></svg>',
  };

  const $ = id => document.getElementById(id);

  let DATA = { totalTopics: 0, topics: [], allAuthorTags: [], lastUpdated: '' };
  let activeTab = 'all';
  let activeCats = new Set();
  let searchQ = '';
  let selDate = '';
  let searchTimer = null;
  let dataSource = 'loading';

  let selectedTags = new Set();
  let selectedStar = 0;
  let selectedFiles = [];
  let previewUrls = [];

  let lightboxImages = [];
  let lightboxIndex = 0;
  let lightboxTouch = null;

  function esc(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  }

  function showToast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function todayString() {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 10);
  }

  function formatTimestamp(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().replace('T', ' ').slice(0, 16);
  }

  function formatDateLabel(date) {
    const match = String(date || '').match(/(\d+)-(\d+)-(\d+)/);
    return match ? parseInt(match[2], 10) + '月' + parseInt(match[3], 10) + '日' : String(date || '');
  }

  function normalizeSource(source) {
    const value = String(source == null ? '' : source).trim().toLowerCase();
    return SOURCE_ALIASES[value] || 'douyin';
  }

  function sourceName(source) {
    const platform = PLATFORMS.find(item => item.id === normalizeSource(source));
    return platform ? platform.label : '抖音';
  }

  function countByPlatform() {
    const counts = {};
    PLATFORM_IDS.forEach(id => { counts[id] = 0; });
    DATA.topics.forEach(topic => {
      if (counts[topic.source] != null) counts[topic.source] += 1;
    });
    return counts;
  }

  function validHttpUrl(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    try {
      const url = new URL(text);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch (error) {
      return '';
    }
  }

  function extractUrls(text) {
    const raw = String(text || '');
    const matches = raw.match(/https?:\/\/[^\s<>"'，,]+/g) || [];
    return [...new Set(matches.map(validHttpUrl).filter(Boolean))];
  }

  function firstUrl(text) {
    const raw = String(text || '').trim();
    return validHttpUrl(raw) || extractUrls(raw)[0] || '';
  }

  function normalizeRefLink(link) {
    return String(link || '')
      .replace(/&amp;/gi, '&')
      .replace(/&#38;/g, '&')
      .trim();
  }

  function getUniqueTopicLinks(topic) {
    const links = Array.isArray(topic && topic.refLinks) ? topic.refLinks : [];
    const result = [];
    const seen = new Set();
    links.forEach(link => {
      const normalized = normalizeRefLink(link);
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      result.push(normalized);
    });
    return result;
  }

  function normalizeTopic(raw, index) {
    const data = raw && typeof raw === 'object' ? raw : {};
    const date = String(data.date || todayString()).slice(0, 10);
    const rating = Number(data.recommendationRating);
    const rank = data.priorityRank == null || data.priorityRank === '' ? null : Number(data.priorityRank);
    const images = Array.isArray(data.images) ? data.images
      .filter(image => image && image.url)
      .map((image, imageIndex) => ({
        id: String(image.id || 'img-' + imageIndex + '-' + (data.id || 'topic')),
        url: String(image.url),
        thumbUrl: String(image.thumbUrl || ''),
      })) : [];
    const refLinks = Array.isArray(data.refLinks) ? data.refLinks.map(normalizeRefLink).filter(Boolean) : [];
    const authorTags = Array.isArray(data.authorTags) ? data.authorTags.map(tag => String(tag)).filter(Boolean) : [];
    const rawVideoFiles = Array.isArray(data.videoFiles) ? data.videoFiles : (Array.isArray(data.videoUrls) ? data.videoUrls : []);
    const videoFiles = rawVideoFiles
      .map(item => (typeof item === 'string' ? { url: item } : item))
      .filter(item => item && item.url)
      .map((item, videoIndex) => ({
        id: String(item.id || 'vid-' + videoIndex + '-' + (data.id || 'topic')),
        url: String(item.url),
      }));

    return {
      id: String(data.id || 'topic-' + index + '-' + Date.now()),
      topicName: String(data.topicName || data.title || ''),
      source: normalizeSource(data.source != null ? data.source : data.platform),
      noteFormat: String(data.noteFormat || '图文/视频皆可'),
      date,
      dateLabel: data.dateLabel || formatDateLabel(date),
      heat: String(data.heat || ''),
      authorTags,
      recommendationRating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
      contentBrief: String(data.contentBrief || ''),
      adaptation: String(data.adaptation || ''),
      videoUrl: firstUrl(data.videoUrl),
      refLinks,
      images,
      videoFiles,
      priorityRank: Number.isInteger(rank) && rank > 0 ? rank : null,
      priorityReason: String(data.priorityReason || ''),
      refData: String(data.refData || ''),
    };
  }

  function normalizeData(source) {
    const input = source && typeof source === 'object' ? source : {};
    const rawTopics = Array.isArray(input.topics) ? input.topics : [];
    const topics = rawTopics.map(normalizeTopic).filter(topic => topic.topicName);
    topics.sort((a, b) => b.date.localeCompare(a.date) || String(a.id).localeCompare(String(b.id)));

    const derivedTags = [];
    topics.forEach(topic => topic.authorTags.forEach(tag => {
      if (!derivedTags.includes(tag)) derivedTags.push(tag);
    }));
    const configuredTags = Array.isArray(input.allAuthorTags) ? input.allAuthorTags.map(tag => String(tag)) : [];
    const allAuthorTags = [...new Set([...FIXED_CATS, ...configuredTags, ...derivedTags])];

    return {
      topics,
      totalTopics: topics.length,
      allAuthorTags,
      lastUpdated: input.lastUpdated ? formatTimestamp(input.lastUpdated) : '',
    };
  }

  async function parseJson(response) {
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error('接口返回格式错误');
    }
  }

  async function readErrorMessage(response) {
    try {
      const payload = await parseJson(response);
      return payload.error || payload.message || '请求失败（' + response.status + '）';
    } catch (error) {
      return '请求失败（' + response.status + '）';
    }
  }

  async function loadData() {
    $('loadingState').style.display = 'flex';
    $('emptyState').style.display = 'none';

    try {
      const response = await fetch('/api/topics', { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const payload = await parseJson(response);
      if (!Array.isArray(payload.topics)) throw new Error('热点接口格式不正确');
      DATA = normalizeData(payload);
      dataSource = 'api';
    } catch (error) {
      console.warn('在线接口不可用，使用内置演示数据：', error);
      DATA = normalizeData(window.HOTSPOT_DATA || {});
      dataSource = 'demo';
      showToast('在线接口暂不可用，已加载内置演示数据');
    } finally {
      $('loadingState').style.display = 'none';
      renderAll();
    }
  }

  function renderAll() {
    renderStats();
    renderTabs();
    renderDateSel();
    renderFilters();
    renderTopics();
  }

  function getAvailableDates() {
    return [...new Set(DATA.topics.map(topic => topic.date).filter(Boolean))].sort().reverse();
  }

  function renderStats() {
    const counts = countByPlatform();
    const tops = DATA.topics.filter(topic => topic.priorityRank).length;
    $('sTotal').textContent = DATA.totalTopics;
    $('sDays').textContent = getAvailableDates().length;
    $('sDouyin').textContent = counts.douyin;
    $('sKuaishou').textContent = counts.kuaishou;
    $('sXhs').textContent = counts.xiaohongshu;
    $('sBilibili').textContent = counts.bilibili;
    $('sWechat').textContent = counts.wechat_channels;
    $('sTop').textContent = tops;
    $('sUpdate').textContent = DATA.lastUpdated || '—';
  }

  function renderTabs() {
    const counts = countByPlatform();
    const tops = DATA.topics.filter(topic => topic.priorityRank).length;
    const tabs = [
      { id: 'all', label: '全部', count: DATA.totalTopics },
      { id: 'latest', label: '最新', count: null },
      ...PLATFORMS.map(item => ({ id: item.id, label: item.label, count: counts[item.id] })),
      { id: 'top', label: 'TOP 推荐', count: tops },
    ];

    const group = $('tabGroup');
    group.innerHTML = '';
    tabs.forEach(tab => {
      const button = document.createElement('button');
      button.className = 'tab-btn' + (tab.id === activeTab ? ' active' : '');
      button.innerHTML = tab.label + (tab.count != null ? '<span class="tc">' + tab.count + '</span>' : '');
      button.addEventListener('click', () => {
        activeTab = tab.id;
        renderTabs();
        renderTopics();
      });
      group.appendChild(button);
    });
  }

  function renderDateSel() {
    const dates = getAvailableDates();
    if (selDate && !dates.includes(selDate)) selDate = '';
    const select = $('dateSelect');
    select.innerHTML = '<option value="">全部日期</option>';
    dates.forEach(date => {
      const option = document.createElement('option');
      option.value = date;
      option.textContent = formatDateLabel(date);
      option.selected = date === selDate;
      select.appendChild(option);
    });
    select.value = selDate;
  }

  function getAvailableCats() {
    const fromTopics = [];
    DATA.topics.forEach(topic => topic.authorTags.forEach(tag => {
      if (!fromTopics.includes(tag)) fromTopics.push(tag);
    }));
    return [...new Set([...FIXED_CATS, ...DATA.allAuthorTags, ...fromTopics])].filter(Boolean);
  }

  function renderFilters() {
    const row = $('filterRow');
    row.innerHTML = '<span class="filter-label">内容类型</span>';
    getAvailableCats().forEach(cat => {
      const button = document.createElement('button');
      button.className = 'filter-tag' + (activeCats.has(cat) ? ' active' : '');
      button.textContent = cat;
      button.addEventListener('click', () => {
        if (activeCats.has(cat)) activeCats.delete(cat);
        else activeCats.add(cat);
        renderFilters();
        renderTopics();
      });
      row.appendChild(button);
    });
  }

  function filterTopics() {
    let list = DATA.topics.slice();
    const dates = getAvailableDates();

    if (PLATFORM_IDS.includes(activeTab)) list = list.filter(topic => topic.source === activeTab);
    else if (activeTab === 'top') list = list.filter(topic => topic.priorityRank != null);
    else if (activeTab === 'latest' && dates.length > 0) list = list.filter(topic => topic.date === dates[0]);

    if (selDate) list = list.filter(topic => topic.date === selDate);
    if (activeCats.size > 0) {
      list = list.filter(topic => topic.authorTags.some(tag => activeCats.has(tag)));
    }
    if (searchQ) {
      const keyword = searchQ.toLowerCase();
      list = list.filter(topic =>
        topic.topicName.toLowerCase().includes(keyword) ||
        topic.contentBrief.toLowerCase().includes(keyword) ||
        topic.adaptation.toLowerCase().includes(keyword) ||
        topic.heat.toLowerCase().includes(keyword) ||
        topic.videoUrl.toLowerCase().includes(keyword) ||
        topic.videoFiles.map(video => video.url).join(' ').toLowerCase().includes(keyword) ||
        topic.authorTags.join(' ').toLowerCase().includes(keyword)
      );
    }
    return list;
  }

  function parseHeat(value) {
    if (!value) return 0;
    const text = String(value);
    const number = parseFloat(text.replace(/[,，]/g, ''));
    return /(万|w)$/i.test(text) ? number * 10000 : (number || 0);
  }

  function heatPercentage(value) {
    const amount = parseHeat(value);
    if (amount <= 0 || !Number.isFinite(amount)) return 0;
    if (amount >= 3000000) return 100;
    return Math.min(99, Math.max(4, Math.round(Math.sqrt(amount / 3000000) * 100)));
  }

  function fmtClass(format) {
    const text = String(format || '').toLowerCase();
    if (text.includes('图文') && !text.includes('视频')) return 'format-img';
    if (text.includes('视频') && !text.includes('图文')) return 'format-vid';
    return 'format-both';
  }

  function fmtIcon(format) {
    const text = String(format || '').toLowerCase();
    if (text.includes('视频') && !text.includes('图文')) return SVG.vid;
    return SVG.img;
  }

  function parseBrief(raw) {
    if (!raw) return [];
    const lines = String(raw).split('\n').map(line => line.trim()).filter(Boolean);
    const points = [];
    for (const line of lines) {
      let cleaned = line.replace(/^[\d、（）()]+[.、）)\]】?\s*/, '').replace(/^[①②③④⑤]\s*/, '');
      cleaned = cleaned.replace(/^(攻略向、实机向、杂谈向、手绘向、AI向、二创向、切片向、剪辑向、视频剪辑向、手绘\/手书向、同人文向|二创\/梗图向、切片\/剪辑向)[：:]\s*/, '');
      if (cleaned.length > 2) points.push(cleaned);
    }
    if (points.length === 0 && raw.length > 0) points.push(String(raw));
    return points;
  }

  function highlightKw(text) {
    let html = esc(text);
    html = html.replace(/“([^”]{2,20})”/g, '<span class="kw">$1</span>');
    html = html.replace(/「([^」]{2,20})」/g, '<span class="kw">$1</span>');
    html = html.replace(/《([^》]{2,12})》/g, '<span class="kw">&laquo;$1&raquo;</span>');
    return html;
  }

  function getCardLinks(topic) {
    const links = [];
    const seen = new Set();
    topic.videoFiles.forEach(video => {
      if (!video.url || seen.has(video.url)) return;
      seen.add(video.url);
      links.push({ url: video.url, label: '打开链接', video: true });
    });
    if (topic.videoUrl && !seen.has(topic.videoUrl)) {
      seen.add(topic.videoUrl);
      links.push({ url: topic.videoUrl, label: '打开链接', video: true });
    }
    getUniqueTopicLinks(topic).forEach(url => {
      if (seen.has(url)) return;
      seen.add(url);
      let label = '参考';
      if (/douyin\.com\/search/i.test(url)) label = '热点搜索';
      else if (/(douyin\.com|kuaishou\.com|xiaohongshu\.com|xhslink\.com|bilibili\.com|b23\.tv|weixin\.qq\.com)/i.test(url)) label = '查看内容';
      links.push({ url, label, video: false });
    });
    return links.slice(0, 3);
  }

  function copyText(text) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => showToast('已复制：' + text));
      return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    showToast('已复制：' + text);
  }

  function renderImageLightbox() {
    if (lightboxImages.length === 0) return;
    const currentImage = lightboxImages[lightboxIndex] || lightboxImages[0];
    if (!currentImage) return;
    $('imageLightboxImg').src = currentImage.url || '';
    $('imageLightboxCounter').textContent = (lightboxIndex + 1) + ' / ' + lightboxImages.length;
    $('imageLightboxPrev').disabled = lightboxImages.length <= 1;
    $('imageLightboxNext').disabled = lightboxImages.length <= 1;
  }

  function openImageLightbox(images, initialIndex) {
    const normalized = (Array.isArray(images) ? images : [])
      .filter(item => item && item.url)
      .map(item => ({ url: String(item.url) }));
    if (normalized.length === 0) return;

    lightboxImages = normalized;
    lightboxIndex = Math.min(Math.max(Number(initialIndex) || 0, 0), normalized.length - 1);
    renderImageLightbox();
    $('imageLightbox').classList.add('show');
    document.body.style.overflow = 'hidden';
  }

  function shiftImageLightbox(offset) {
    if (lightboxImages.length <= 1) return;
    const total = lightboxImages.length;
    lightboxIndex = (lightboxIndex + offset + total) % total;
    renderImageLightbox();
  }

  function closeImageLightbox() {
    $('imageLightbox').classList.remove('show');
    $('imageLightboxImg').removeAttribute('src');
    $('imageLightboxCounter').textContent = '1 / 1';
    lightboxImages = [];
    lightboxIndex = 0;
    lightboxTouch = null;
    if (!$('uploadOverlay').classList.contains('show')) document.body.style.overflow = '';
  }

  function buildCard(topic, index) {
    const card = document.createElement('div');
    card.className = 'topic-card';
    card.style.animationDelay = Math.min(index * 0.04, 0.4) + 's';

    const sourceClass = 'source-' + topic.source;
    const stripeClass = topic.source;
    const badge = topic.priorityRank ? '<span class="top-badge">TOP ' + topic.priorityRank + '</span>' : '';
    const rating = topic.recommendationRating;
    const recommendationHtml = rating
      ? '<div class="recommendation-rating" aria-label="推荐程度 ' + rating + ' 星"><span>推荐程度</span><strong title="' + rating + ' 星">' + '★'.repeat(rating) + '</strong></div>'
      : '';

    let tags = '<span class="card-tag ' + sourceClass + '">' + sourceName(topic.source) + '</span>';
    tags += '<span class="card-tag ' + fmtClass(topic.noteFormat) + '">' + fmtIcon(topic.noteFormat) + ' ' + esc(topic.noteFormat) + '</span>';
    topic.authorTags.forEach(tag => { tags += '<span class="card-tag cat">' + esc(tag) + '</span>'; });

    let heatHtml = '';
    if (topic.heat) {
      const percentage = heatPercentage(topic.heat);
      const heatLevel = percentage >= 100 ? 'heat-high' : (percentage >= 55 ? 'heat-mid' : 'heat-low');
      heatHtml = '<div class="heat-row">'
        + '<span class="heat-label">热度</span>'
        + '<span class="heat-val">' + esc(topic.heat) + '</span>'
        + '<div class="heat-bar" role="progressbar" aria-valuenow="' + percentage + '" aria-valuemin="0" aria-valuemax="100">'
        + '<div class="heat-fill ' + heatLevel + '" style="width:' + percentage + '%"></div></div>'
        + '</div>';
    }

    const adaptationHtml = topic.adaptation ? '<div class="card-adaptation">' + esc(topic.adaptation) + '</div>' : '';
    const priorityHtml = topic.priorityReason ? '<div class="card-priority-reason">' + esc(topic.priorityReason) + '</div>' : '';

    const topicImages = topic.images;
    let topicImageHtml = '';
    if (topicImages.length > 0) {
      const thumbs = topicImages.slice(0, 4).map((image, imageIndex) =>
        '<div class="topic-image-item">' +
          '<button class="topic-image-thumb" type="button" data-image-index="' + imageIndex + '" title="点击查看大图">' +
            '<img src="' + esc(image.thumbUrl || image.url) + '" alt="热点图片" loading="lazy" decoding="async">' +
          '</button>' +
        '</div>'
      ).join('');
      topicImageHtml = '<div class="topic-image-panel"><div class="topic-image-grid">' + thumbs + '</div></div>';
    }

    const points = parseBrief(topic.contentBrief);
    const briefId = 'brief-' + String(topic.id).replace(/[^a-zA-Z0-9_-]/g, '');
    let briefHtml = '';
    if (points.length <= 1) {
      briefHtml = '<div class="card-brief-text">' + highlightKw(points[0] || '') + '</div>';
    } else {
      const collapsed = points.length > 2;
      briefHtml = '<ul class="card-points' + (collapsed ? ' collapsed' : '') + '" id="' + briefId + '">';
      points.forEach(point => { briefHtml += '<li>' + highlightKw(point) + '</li>'; });
      briefHtml += '</ul>';
      if (collapsed) briefHtml += '<button class="expand-btn" data-target="' + briefId + '">展开 ' + points.length + ' 条方向</button>';
    }

    const cardLinks = getCardLinks(topic);
    const linksHtml = cardLinks.map(link => {
      if (link.video) {
        return '<a class="card-open-link" href="' + esc(link.url) + '" target="_blank" rel="noopener">' + SVG.link + ' ' + link.label + '</a>';
      }
      return '<a href="' + esc(link.url) + '" target="_blank" rel="noopener">' + SVG.link + ' ' + link.label + '</a>';
    }).join('');
    const deleteHtml = '<button class="card-open-link card-delete-btn" type="button" data-delete-id="' + esc(topic.id) + '" title="删除此热点">' + SVG.trash + ' 删除</button>';

    const refData = topic.refData ? '<span>' + esc(topic.refData) + '</span>' : '';
    card.innerHTML =
      '<div class="card-source-stripe ' + stripeClass + '"></div>' +
      '<div class="card-body">' +
        '<div class="card-top"><div class="card-title" title="点击复制热点话题">' + esc(topic.topicName) + '</div>' + badge + '</div>' +
        '<div class="card-tags">' + tags + '</div>' +
        recommendationHtml + heatHtml + adaptationHtml + briefHtml + topicImageHtml + priorityHtml +
      '</div>' +
      '<div class="card-footer"><span>' + esc(topic.dateLabel || topic.date) + ' ' + refData + '</span><span class="footer-links">' + linksHtml + deleteHtml + '</span></div>';

    card.querySelector('.card-title').addEventListener('click', () => copyText(topic.topicName));
    card.querySelector('.card-delete-btn').addEventListener('click', () => deleteSingleTopic(topic));

    const expandBtn = card.querySelector('.expand-btn');
    if (expandBtn) {
      const expandLabel = '展开 ' + points.length + ' 条方向';
      expandBtn.addEventListener('click', () => {
        const list = card.querySelector('#' + expandBtn.dataset.target);
        const collapsed = list.classList.toggle('collapsed');
        expandBtn.textContent = collapsed ? expandLabel : '收起';
      });
    }

    card.querySelectorAll('[data-image-index]').forEach(button => {
      button.addEventListener('click', () => openImageLightbox(topicImages, Number(button.dataset.imageIndex) || 0));
    });

    return card;
  }

  function renderTopics() {
    const listEl = $('topicList');
    const emptyEl = $('emptyState');
    const resultsBar = $('resultsBar');
    const filtered = filterTopics();

    const hasFilter = activeTab !== 'all' || activeCats.size > 0 || searchQ || selDate;
    resultsBar.style.display = hasFilter ? 'flex' : 'none';
    $('resultsCount').textContent = filtered.length;

    if (filtered.length === 0) {
      listEl.innerHTML = '';
      emptyEl.style.display = 'block';
      return;
    }

    emptyEl.style.display = 'none';
    listEl.innerHTML = '';

    const groups = new Map();
    filtered.forEach(topic => {
      if (!groups.has(topic.date)) groups.set(topic.date, []);
      groups.get(topic.date).push(topic);
    });

    let cardIndex = 0;
    for (const [date, topics] of groups) {
      const section = document.createElement('div');
      section.className = 'date-group';
      section.innerHTML =
        '<div class="date-header">' +
          '<div class="date-title">' + formatDateLabel(date) + '</div>' +
          '<div class="date-count">' + topics.length + ' 条热点</div>' +
          '<div class="date-actions">' +
            '<button class="danger-btn date-delete" type="button" data-date="' + esc(date) + '" title="删除当天全部热点">' + SVG.trash + ' 删除当天</button>' +
            '<button class="date-report-link date-report-export" type="button">导出当日报告 →</button>' +
          '</div>' +
        '</div>' +
        '<div class="topic-grid"></div>';

      const grid = section.querySelector('.topic-grid');
      topics.forEach(topic => grid.appendChild(buildCard(topic, cardIndex++)));
      section.querySelector('.date-report-export').addEventListener('click', () => exportFilteredReport(topics, date));
      section.querySelector('.date-delete').addEventListener('click', () => deleteDateTopics(date));
      listEl.appendChild(section);
    }
  }

  function csvCell(value) {
    return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
  }

  function downloadCsv(rows, filename) {
    const header = ['热点话题', '来源', '内容类型', '笔记形式', '内容简述', '推荐星级', '热度', '视频链接', '上传视频链接', '参考链接', '图片链接', '日期'];
    const lines = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + lines], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function topicToCsvRow(topic) {
    return [
      topic.topicName,
      sourceName(topic.source),
      topic.authorTags.join('/'),
      topic.noteFormat,
      topic.contentBrief.replace(/\n/g, ' | '),
      topic.recommendationRating ? topic.recommendationRating + '星' : '',
      topic.heat,
      topic.videoUrl,
      topic.videoFiles.map(video => video.url).join(' '),
      getUniqueTopicLinks(topic).join(' '),
      topic.images.map(image => image.url).join(' '),
      topic.date,
    ];
  }

  function exportTopics() {
    const filtered = filterTopics();
    if (filtered.length === 0) {
      showToast('没有可导出的热点');
      return;
    }
    downloadCsv(
      filtered.map(topicToCsvRow),
      '和平精英热点导出_' + new Date().toISOString().slice(0, 10) + '.csv'
    );
    showToast('已导出 ' + filtered.length + ' 条热点');
  }

  function exportFilteredReport(topics, date) {
    if (!Array.isArray(topics) || topics.length === 0) {
      showToast('没有可导出的热点');
      return;
    }
    downloadCsv(topics.map(topicToCsvRow), '和平精英热点报告_' + date + '.csv');
    showToast('已导出 ' + topics.length + ' 条热点报告');
  }

  async function requestDelete(payload) {
    const response = await fetch('/api/topics', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const result = await parseJson(response);
    return Number(result.deleted) || 0;
  }

  function applyDeleted(ids, dateToClear) {
    const removed = new Set(ids.map(id => String(id)));
    DATA.topics = DATA.topics.filter(topic => !removed.has(String(topic.id)));
    DATA.totalTopics = DATA.topics.length;
    if (dateToClear && selDate === dateToClear) selDate = '';
    renderAll();
  }

  async function deleteSingleTopic(topic) {
    if (!window.confirm('确定删除热点「' + topic.topicName + '」吗？此操作不可恢复。')) return;
    try {
      const count = await requestDelete({ id: topic.id });
      if (!count) throw new Error('没有找到要删除的热点');
      applyDeleted([topic.id]);
      showToast('已删除热点：' + topic.topicName);
    } catch (error) {
      showToast(error.message || '删除失败，请稍后重试');
    }
  }

  async function deleteDateTopics(date) {
    const ids = DATA.topics.filter(topic => topic.date === date).map(topic => topic.id);
    if (ids.length === 0) return;
    if (!window.confirm('确定删除 ' + formatDateLabel(date) + ' 的全部 ' + ids.length + ' 条热点吗？此操作不可恢复。')) return;
    try {
      await requestDelete({ date });
      applyDeleted(ids, date);
      showToast('已删除 ' + ids.length + ' 条热点');
    } catch (error) {
      showToast(error.message || '删除失败，请稍后重试');
    }
  }

  function clearErrors() {
    document.querySelectorAll('#uploadForm .field-error').forEach(el => { el.textContent = ''; });
  }

  function setFormErrors(errors) {
    document.querySelectorAll('#uploadForm .field-error').forEach(el => {
      el.textContent = errors[el.dataset.for] || '';
    });
  }

  function renderTagPicker() {
    const picker = $('tagPicker');
    picker.innerHTML = '';
    FIXED_CATS.forEach(cat => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tag-option' + (selectedTags.has(cat) ? ' active' : '');
      button.textContent = cat;
      button.addEventListener('click', () => {
        if (selectedTags.has(cat)) selectedTags.delete(cat);
        else selectedTags.add(cat);
        renderTagPicker();
      });
      picker.appendChild(button);
    });
  }

  function renderStarPicker() {
    document.querySelectorAll('#starPicker .star-btn').forEach(button => {
      const star = Number(button.dataset.star);
      button.classList.toggle('on', star <= selectedStar);
    });
    $('starHint').textContent = selectedStar ? selectedStar + ' 星' : '未设置';
  }

  function renderImagePreview() {
    const preview = $('imagePreview');
    previewUrls.forEach(url => URL.revokeObjectURL(url));
    previewUrls = [];
    preview.innerHTML = '';

    selectedFiles.forEach((file, index) => {
      const url = URL.createObjectURL(file);
      previewUrls.push(url);
      const item = document.createElement('div');
      item.className = 'preview-item';
      item.innerHTML =
        '<img src="' + esc(url) + '" alt="' + esc(file.name) + '">' +
        '<button class="preview-remove" type="button" aria-label="移除图片">×</button>';
      item.querySelector('.preview-remove').addEventListener('click', () => {
        selectedFiles.splice(index, 1);
        renderImagePreview();
      });
      preview.appendChild(item);
    });
  }

  function addImageFiles(files, messagePrefix) {
    const errors = [];
    let added = 0;

    Array.from(files || []).forEach(file => {
      if (!String(file.type || '').startsWith('image/')) {
        errors.push('只能上传图片文件');
        return;
      }
      if (selectedFiles.length >= MAX_IMAGES) {
        errors.push('最多上传 ' + MAX_IMAGES + ' 张图片');
        return;
      }
      selectedFiles.push(file);
      added++;
    });

    renderImagePreview();
    if (errors.length) showToast(errors[0]);
    else if (added > 0) showToast((messagePrefix || '已选择 ') + added + ' 张图片');
  }

  function getClipboardImageFiles(clipboardData) {
    if (!clipboardData) return [];
    const files = [];
    const seen = new Set();

    Array.from(clipboardData.items || []).forEach(item => {
      if (item.kind !== 'file') return;
      const type = String(item.type || '');
      if (type && !type.startsWith('image/')) return;
      const file = item.getAsFile && item.getAsFile();
      if (!file || seen.has(file)) return;
      if (String(file.type || '') && !String(file.type).startsWith('image/')) return;
      seen.add(file);
      files.push(file);
    });

    if (files.length === 0) {
      Array.from(clipboardData.files || []).forEach(file => {
        if (String(file.type || '').startsWith('image/') && !seen.has(file)) {
          seen.add(file);
          files.push(file);
        }
      });
    }

    return files;
  }

  function resetUploadForm() {
    $('uploadForm').reset();
    selectedTags.clear();
    selectedStar = 0;
    selectedFiles = [];
    clearErrors();
    renderTagPicker();
    renderStarPicker();
    renderImagePreview();
    $('aiHint').textContent = '粘贴视频链接后点击 AI，自动分析并填写整张表单';
  }

  function openUploadOverlay() {
    resetUploadForm();
    $('fDate').value = todayString();
    $('uploadOverlay').classList.add('show');
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('fVideoUrl').focus(), 60);
  }

  function closeUploadOverlay() {
    $('uploadOverlay').classList.remove('show');
    if (!$('imageLightbox').classList.contains('show')) document.body.style.overflow = '';
  }

  function setSubmitting(submitting) {
    $('uploadSubmit').disabled = submitting;
    $('uploadCancel').disabled = submitting;
    $('uploadClose').disabled = submitting;
    $('fImages').disabled = submitting;
    $('aiGenerateBtn').disabled = submitting;
    $('uploadSubmit').textContent = submitting ? '发布中...' : '发布热点';
  }

  function showUploadProgress(message) {
    $('uploadStatus').textContent = message;
    $('uploadProgress').style.display = 'flex';
  }

  function hideUploadProgress() {
    $('uploadProgress').style.display = 'none';
  }

  function setAiLoading(loading) {
    $('aiGenerateBtn').disabled = loading;
    $('aiGenerateBtn').textContent = loading ? '分析中...' : 'AI 分析视频链接';
    $('aiHint').textContent = loading
      ? '正在分析视频链接并填写表单...'
      : '粘贴视频链接后点击 AI，自动分析并填写整张表单';
  }

  function applyAiSuggestions(suggestions) {
    const data = suggestions && typeof suggestions === 'object' ? suggestions : {};
    if (data.topicName) $('fTopicName').value = String(data.topicName);
    if (data.source) $('fSource').value = normalizeSource(data.source);
    if (['视频', '图文', '图文/视频皆可'].includes(data.noteFormat)) $('fNoteFormat').value = data.noteFormat;
    if (data.heat) $('fHeat').value = String(data.heat);
    if (data.contentBrief) $('fBrief').value = String(data.contentBrief);
    if (data.adaptation) $('fAdaptation').value = String(data.adaptation);

    if (Array.isArray(data.tags)) {
      selectedTags = new Set(data.tags.map(tag => String(tag)).filter(tag => FIXED_CATS.includes(tag)).slice(0, 3));
      renderTagPicker();
    }

    const rating = Number(data.recommendationRating);
    if (Number.isInteger(rating) && rating >= 1 && rating <= 5) {
      selectedStar = rating;
      renderStarPicker();
    }

    $('aiHint').textContent = Array.isArray(data.titles) && data.titles.length
      ? '已根据视频链接填写表单，标题建议：' + data.titles.slice(0, 2).join(' / ')
      : '已根据视频链接填写表单，可继续修改';
  }

  async function generateAiSuggestions() {
    const rawVideoUrl = $('fVideoUrl').value.trim();
    const videoUrl = firstUrl(rawVideoUrl);
    if (!rawVideoUrl || !videoUrl) {
      setFormErrors({ videoUrl: '请先填写有效的视频链接' });
      showToast('请先填写视频链接，再点击 AI 分析');
      return;
    }

    clearErrors();
    let successHint = '';
    setAiLoading(true);
    try {
      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrl }),
      });
      if (!response.ok) throw new Error(await readErrorMessage(response));
      const contentType = String(response.headers.get('content-type') || '');
      if (!contentType.includes('application/json')) {
        throw new Error('接口未返回 JSON（' + (contentType || '未知类型') + '），请用 wrangler pages dev 启动本地服务');
      }
      const payload = await parseJson(response);
      applyAiSuggestions(payload.suggestions || {});
      successHint = $('aiHint').textContent;
      showToast('AI 已根据视频链接填写表单');
    } catch (error) {
      $('aiHint').textContent = '视频链接分析失败，可手动填写';
      showToast(error.message || 'AI 分析失败，请稍后重试');
    } finally {
      setAiLoading(false);
      if (successHint) $('aiHint').textContent = successHint;
    }
  }

  function collectPayload() {
    clearErrors();
    const errors = {};
    const topicName = $('fTopicName').value.trim();
    const rawVideo = $('fVideoUrl').value.trim();
    const videoUrl = firstUrl(rawVideo);

    if (!topicName) errors.topicName = '请填写热点话题';
    if (rawVideo && !videoUrl) errors.videoUrl = '请输入有效的 http/https 链接';

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      showToast('请检查表单中标红的字段');
      return null;
    }

    return {
      topicName,
      source: $('fSource').value,
      noteFormat: $('fNoteFormat').value,
      date: $('fDate').value || todayString(),
      heat: $('fHeat').value.trim(),
      authorTags: [...selectedTags],
      recommendationRating: selectedStar || null,
      contentBrief: $('fBrief').value.trim(),
      adaptation: $('fAdaptation').value.trim(),
      videoUrl,
      refLinks: extractUrls($('fRefLinks').value),
      images: [],
    };
  }

  function createThumbnail(file, maxSize = 480, quality = 0.72) {
    return new Promise(resolve => {
      const objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(objectUrl);
        try {
          const scale = Math.min(1, maxSize / Math.max(image.width || 1, image.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((image.width || 1) * scale));
          canvas.height = Math.max(1, Math.round((image.height || 1) * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(blob => resolve(blob || null), 'image/webp', quality);
        } catch (error) {
          resolve(null);
        }
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      };
      image.src = objectUrl;
    });
  }

  async function uploadImages(files) {
    if (!files || files.length === 0) return [];
    const formData = new FormData();
    const thumbs = await Promise.all(files.map(file => createThumbnail(file)));
    files.forEach(file => formData.append('images', file, file.name));
    if (thumbs.every(Boolean)) {
      thumbs.forEach((thumb, index) => formData.append('thumbs', thumb, 'thumb-' + index + '.webp'));
    }

    const response = await fetch('/api/images', { method: 'POST', body: formData });
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const payload = await parseJson(response);
    if (!Array.isArray(payload.images)) throw new Error('图片上传接口格式错误');
    return payload.images.map(image => ({
      id: String(image.id || ''),
      url: String(image.url || ''),
      thumbUrl: String(image.thumbUrl || ''),
    })).filter(image => image.url);
  }

  async function postTopic(payload) {
    const response = await fetch('/api/topics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const result = await parseJson(response);
    return normalizeTopic(result.topic || result, DATA.topics.length);
  }

  async function handleUploadSubmit(event) {
    event.preventDefault();
    const payload = collectPayload();
    if (!payload) return;

    setSubmitting(true);
    try {
      if (selectedFiles.length > 0) {
        showUploadProgress('正在上传 ' + selectedFiles.length + ' 张图片...');
        payload.images = await uploadImages(selectedFiles);
      }

      showUploadProgress('正在发布热点...');
      const created = await postTopic(payload);

      DATA.topics.unshift(created);
      DATA.totalTopics = DATA.topics.length;
      created.authorTags.forEach(tag => {
        if (!DATA.allAuthorTags.includes(tag)) DATA.allAuthorTags.push(tag);
      });
      DATA.lastUpdated = formatTimestamp(new Date().toISOString());

      activeTab = 'all';
      activeCats.clear();
      searchQ = '';
      selDate = created.date;
      $('searchInput').value = '';
      renderAll();

      closeUploadOverlay();
      showToast('发布成功：' + created.topicName);
    } catch (error) {
      showToast(error.message || '发布失败，请稍后重试');
    } finally {
      setSubmitting(false);
      hideUploadProgress();
    }
  }

  $('dateSelect').addEventListener('change', event => {
    selDate = event.target.value;
    renderTopics();
  });

  $('searchInput').addEventListener('input', event => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchQ = event.target.value.trim();
      renderTopics();
    }, 180);
  });

  $('clearFilters').addEventListener('click', () => {
    activeTab = 'all';
    activeCats.clear();
    searchQ = '';
    selDate = '';
    $('searchInput').value = '';
    $('dateSelect').value = '';
    renderAll();
  });

  $('exportBtn').addEventListener('click', exportTopics);
  $('uploadBtn').addEventListener('click', openUploadOverlay);
  $('emptyUploadBtn').addEventListener('click', openUploadOverlay);
  $('uploadCancel').addEventListener('click', closeUploadOverlay);
  $('uploadClose').addEventListener('click', closeUploadOverlay);
  $('uploadForm').addEventListener('submit', handleUploadSubmit);
  $('aiGenerateBtn').addEventListener('click', generateAiSuggestions);

  document.querySelectorAll('#starPicker .star-btn').forEach(button => {
    button.addEventListener('click', () => {
      const star = Number(button.dataset.star);
      selectedStar = selectedStar === star ? 0 : star;
      renderStarPicker();
    });
  });

  $('imageDrop').addEventListener('click', () => $('fImages').click());
  $('imageDrop').addEventListener('dragover', event => {
    event.preventDefault();
    $('imageDrop').classList.add('dragover');
  });
  $('imageDrop').addEventListener('dragleave', () => $('imageDrop').classList.remove('dragover'));
  $('imageDrop').addEventListener('drop', event => {
    event.preventDefault();
    $('imageDrop').classList.remove('dragover');
    addImageFiles(event.dataTransfer.files);
  });
  $('fImages').addEventListener('change', event => {
    addImageFiles(event.target.files);
    event.target.value = '';
  });

  document.addEventListener('paste', event => {
    if (!$('uploadOverlay').classList.contains('show')) return;
    const pasted = getClipboardImageFiles(event.clipboardData);
    if (pasted.length === 0) return;
    event.preventDefault();
    addImageFiles(pasted, '已从剪贴板添加 ');
  });

  $('imageLightboxPrev').addEventListener('click', () => shiftImageLightbox(-1));
  $('imageLightboxNext').addEventListener('click', () => shiftImageLightbox(1));
  $('imageLightboxClose').addEventListener('click', closeImageLightbox);
  $('imageLightbox').addEventListener('click', event => {
    if (event.target === $('imageLightbox')) closeImageLightbox();
  });

  const stage = document.querySelector('.image-lightbox-stage');
  stage.addEventListener('touchstart', event => {
    if (!event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    lightboxTouch = {
      startX: touch.clientX,
      startY: touch.clientY,
      currentX: touch.clientX,
      currentY: touch.clientY,
    };
  }, { passive: true });
  stage.addEventListener('touchmove', event => {
    if (!lightboxTouch || !event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    lightboxTouch.currentX = touch.clientX;
    lightboxTouch.currentY = touch.clientY;
  }, { passive: true });
  stage.addEventListener('touchend', () => {
    if (!lightboxTouch) return;
    const deltaX = lightboxTouch.currentX - lightboxTouch.startX;
    const deltaY = lightboxTouch.currentY - lightboxTouch.startY;
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);
    lightboxTouch = null;
    if (lightboxImages.length <= 1) return;
    if (absX < 44 || absX <= absY) return;
    shiftImageLightbox(deltaX < 0 ? 1 : -1);
  });
  stage.addEventListener('touchcancel', () => { lightboxTouch = null; });

  document.addEventListener('keydown', event => {
    if (event.key === '/' && document.activeElement.tagName !== 'INPUT' &&
        !$('uploadOverlay').classList.contains('show') && !$('imageLightbox').classList.contains('show')) {
      event.preventDefault();
      $('searchInput').focus();
    }
    if (event.key === 'Escape') {
      if ($('imageLightbox').classList.contains('show')) closeImageLightbox();
      else if ($('uploadOverlay').classList.contains('show')) closeUploadOverlay();
      else $('searchInput').blur();
    }
    if ($('imageLightbox').classList.contains('show') && event.key === 'ArrowLeft') {
      event.preventDefault();
      shiftImageLightbox(-1);
    }
    if ($('imageLightbox').classList.contains('show') && event.key === 'ArrowRight') {
      event.preventDefault();
      shiftImageLightbox(1);
    }
  });

  window.addEventListener('scroll', () => {
    $('toolbar').classList.toggle('scrolled', window.scrollY > 100);
  });

  renderTagPicker();
  renderStarPicker();
  renderImagePreview();
  $('fDate').value = todayString();
  loadData();
})();
