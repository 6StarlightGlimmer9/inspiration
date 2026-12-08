(function () {
  'use strict';

  const FIXED_CATS = ['搞笑', '整活', '攻略', '教程', '测评', '实况', '资讯', '剧情', '剪辑', '灵感', '其他'];
  const MAX_IMAGES = 10;
  const ALLOWED_IMAGE_TYPES = window.APP_CONFIG ? window.APP_CONFIG.allowedImageTypes : [];
  const PLATFORMS = [
    { id: 'douyin', label: '抖音' },
    { id: 'kuaishou', label: '快手' },
    { id: 'xiaohongshu', label: '小红书' },
    { id: 'bilibili', label: 'B站' },
    { id: 'wechat_channels', label: '微信视频号' },
  ];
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
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>',
  };

  const $ = id => document.getElementById(id);

  let DATA = { totalTopics: 0, topics: [], allAuthorTags: [], lastUpdated: '' };
  let activeTab = 'all';
  let activeCats = new Set();
  let searchQ = '';
  let selDate = '';
  let searchTimer = null;

  let selectedTags = new Set();
  let selectedStar = 0;
  let selectedFiles = [];
  let previewUrls = [];
  let editingTopic = null;
  let editingImages = [];

  let lightboxImages = [];
  let lightboxIndex = 0;
  let lightboxTouch = null;

  function esc(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  }

  function normalizeTags(input) {
    const list = Array.isArray(input) ? input : [];
    return [...new Set(list.map(tag => String(tag).trim()).filter(tag => FIXED_CATS.includes(tag)))];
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

  function escapeAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function safeAttrUrl(value, allowDataImage, allowBlob) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return '';
    if (allowDataImage && /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(text)) return text;
    if (allowBlob && /^blob:/i.test(text)) return text;
    try {
      const url = new URL(text, window.location.href);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch (error) {
      return '';
    }
  }

  function extractUrls(text) {
    const raw = String(text || '');
    const matches = raw.match(/(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:[^\s<>"'，,。；、！!]*)?/gi) || [];
    const normalized = matches.map(item => /^https?:\/\//i.test(item) ? item : 'https://' + item);
    return [...new Set(normalized.map(validHttpUrl).filter(Boolean))];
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
    const authorTags = normalizeTags(data.authorTags);

    return {
      id: String(data.id || 'topic-' + index + '-' + Date.now()),
      topicName: String(data.topicName || ''),
      source: normalizeSource(data.source),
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
      priorityRank: Number.isInteger(rank) && rank > 0 ? rank : null,
      priorityReason: String(data.priorityReason || ''),
      createdAt: String(data.createdAt || ''),
      updatedAt: String(data.updatedAt || ''),
    };
  }

  function normalizeData(source) {
    const input = source && typeof source === 'object' ? source : {};
    const rawTopics = Array.isArray(input.topics) ? input.topics : [];
    const topics = rawTopics.map(normalizeTopic).filter(topic => topic.topicName);
    topics.sort((a, b) =>
      b.date.localeCompare(a.date) ||
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
      String(a.id).localeCompare(String(b.id))
    );

    const derivedTags = [];
    topics.forEach(topic => topic.authorTags.forEach(tag => {
      if (!derivedTags.includes(tag)) derivedTags.push(tag);
    }));
    const configuredTags = normalizeTags(Array.isArray(input.allAuthorTags) ? input.allAuthorTags : []);
    const allAuthorTags = [...new Set([...FIXED_CATS, ...configuredTags, ...derivedTags])];

    return {
      topics,
      totalTopics: topics.length,
      allAuthorTags,
      lastUpdated: input.lastUpdated ? formatTimestamp(input.lastUpdated) : '',
    };
  }

  async function loadData() {
    $('loadingState').style.display = 'flex';
    $('emptyState').style.display = 'none';

    try {
      if (!window.CloudAdapter || window.CloudAdapter.unavailable) {
        throw new Error((window.CloudAdapter && window.CloudAdapter.reason) || '云服务尚未就绪');
      }
      const payload = await window.CloudAdapter.getTopics();
      if (!Array.isArray(payload.topics)) throw new Error('热点数据格式不正确');
      DATA = normalizeData(payload);
    } catch (error) {
      console.warn('云服务不可用，使用内置演示数据：', error);
      DATA = normalizeData(window.HOTSPOT_DATA || {});
      showToast('云服务暂不可用，已加载内置演示数据');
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
    const platformCounts = {};
    PLATFORMS.forEach(platform => { platformCounts[platform.id] = 0; });
    DATA.topics.forEach(topic => {
      if (platformCounts[topic.source] != null) platformCounts[topic.source] += 1;
    });
    document.querySelectorAll('[data-platform-count]').forEach(el => {
      el.textContent = platformCounts[el.dataset.platformCount] || 0;
    });
    $('sTotal').textContent = DATA.totalTopics;
    $('sDays').textContent = getAvailableDates().length;
    $('sTop').textContent = DATA.topics.filter(topic => topic.recommendationRating === 5).length;
    $('sUpdate').textContent = DATA.lastUpdated || '—';
  }

  function renderTabs() {
    const tabs = [
      { id: 'all', label: '全部', count: DATA.totalTopics },
      { id: 'latest', label: '最新', count: null },
      { id: 'star', label: '五星推荐', count: DATA.topics.filter(topic => topic.recommendationRating === 5).length },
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
    return [...new Set([...FIXED_CATS, ...normalizeTags(DATA.allAuthorTags), ...fromTopics])].filter(Boolean);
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

    if (activeTab === 'star') list = list.filter(topic => topic.recommendationRating === 5);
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
    if (topic.videoUrl) links.push({ url: topic.videoUrl, label: '打开链接', video: true });
    return links.slice(0, 3);
  }

  function copyText(text) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text)
        .then(() => showToast('已复制：' + text))
        .catch(() => showToast('复制失败，请手动复制'));
      return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    showToast(copied ? '已复制：' + text : '复制失败，请手动复制');
  }

  function renderImageLightbox() {
    if (lightboxImages.length === 0) return;
    const currentImage = lightboxImages[lightboxIndex] || lightboxImages[0];
    if (!currentImage) return;
    $('imageLightboxImg').src = safeAttrUrl(currentImage.url, true) || '';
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

    const stripeClass = topic.source;
    const rating = topic.recommendationRating;
    const badge = topic.priorityRank
      ? '<span class="top-badge">TOP ' + topic.priorityRank + '</span>'
      : (rating === 5 ? '<span class="top-badge">★ 五星推荐</span>' : '');
    const recommendationHtml = rating
      ? '<div class="recommendation-rating" aria-label="推荐程度 ' + rating + ' 星"><span>推荐程度</span><strong title="' + rating + ' 星">' + '★'.repeat(rating) + '</strong></div>'
      : '';

    let tags = '<span class="card-tag ' + fmtClass(topic.noteFormat) + '">' + fmtIcon(topic.noteFormat) + ' ' + esc(topic.noteFormat) + '</span>';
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
      const imageGridId = 'images-' + String(topic.id).replace(/[^a-zA-Z0-9_-]/g, '');
      const imageCollapsed = topicImages.length > 1;
      const thumbs = topicImages.map((image, imageIndex) =>
        '<div class="topic-image-item">' +
          '<button class="topic-image-thumb" type="button" data-image-index="' + imageIndex + '" title="点击查看大图">' +
            '<img src="' + escapeAttr(safeAttrUrl(image.thumbUrl || image.url, true)) + '" alt="热点图片" loading="lazy" decoding="async">' +
          '</button>' +
        '</div>'
      ).join('');
      topicImageHtml = '<div class="topic-image-panel">' +
        '<div class="topic-image-grid' + (imageCollapsed ? ' collapsed' : '') + '" id="' + imageGridId + '">' + thumbs + '</div>' +
        (imageCollapsed ? '<button class="image-expand-btn" type="button" data-target="' + imageGridId + '">展开图片</button>' : '') +
        '</div>';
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
      if (collapsed) briefHtml += '<button class="expand-btn" data-target="' + escapeAttr(briefId) + '">展开</button>';
    }

    const refLinks = getUniqueTopicLinks(topic);
    const refLinksHtml = refLinks.length
      ? '<div class="card-ref-links"><div class="card-ref-title">参考链接</div><div class="card-ref-list">' +
        refLinks.map(url => {
          const label = url.length > 80 ? url.slice(0, 77) + '...' : url;
          return '<a href="' + escapeAttr(safeAttrUrl(url)) + '" target="_blank" rel="noopener noreferrer">' + SVG.link + ' <span>' + esc(label) + '</span></a>';
        }).join('') +
        '</div></div>'
      : '';

    const cardLinks = getCardLinks(topic);
    const linksHtml = cardLinks.map(link => {
      if (link.video) {
        return '<a class="card-open-link" href="' + escapeAttr(safeAttrUrl(link.url)) + '" target="_blank" rel="noopener noreferrer">' + SVG.link + ' ' + link.label + '</a>';
      }
      return '<a href="' + escapeAttr(safeAttrUrl(link.url)) + '" target="_blank" rel="noopener noreferrer">' + SVG.link + ' ' + link.label + '</a>';
    }).join('');
    const dayTopics = DATA.topics.filter(item => item.date === topic.date);
    const dayIndex = dayTopics.findIndex(item => item.id === topic.id);
    const canMoveUp = dayIndex > 0;
    const canMoveDown = dayIndex >= 0 && dayIndex < dayTopics.length - 1;
    const moveHtml =
      '<button class="card-open-link card-move-btn" type="button" data-move-direction="up" data-move-id="' + escapeAttr(topic.id) + '" title="上移" ' + (canMoveUp ? '' : 'disabled') + '>' + SVG.up + ' 上移</button>' +
      '<button class="card-open-link card-move-btn" type="button" data-move-direction="down" data-move-id="' + escapeAttr(topic.id) + '" title="下移" ' + (canMoveDown ? '' : 'disabled') + '>' + SVG.down + ' 下移</button>';
    const editHtml = '<button class="card-open-link card-edit-btn" type="button" data-edit-id="' + escapeAttr(topic.id) + '" title="编辑此热点">' + SVG.edit + ' 编辑</button>';
    const deleteHtml = '<button class="card-open-link card-delete-btn" type="button" data-delete-id="' + escapeAttr(topic.id) + '" title="删除此热点">' + SVG.trash + ' 删除</button>';

    const dateHtml = '<span class="card-date">' + esc(topic.dateLabel || topic.date) + '</span>';
    card.innerHTML =
      '<div class="card-source-stripe ' + stripeClass + '"></div>' +
      '<div class="card-body">' +
        '<div class="card-top"><div class="card-title" title="点击复制热点话题">' + esc(topic.topicName) + '</div>' +
          '<div class="card-top-meta">' + dateHtml + '</div>' +
        '</div>' +
        '<div class="card-tags">' + badge + tags + '</div>' +
        recommendationHtml + heatHtml + adaptationHtml + briefHtml + refLinksHtml + topicImageHtml + priorityHtml +
      '</div>' +
      '<div class="card-footer"><span></span><span class="footer-links">' + linksHtml + editHtml + moveHtml + deleteHtml + '</span></div>';

    card.querySelector('.card-title').addEventListener('click', () => copyText(topic.topicName));
    card.querySelector('.card-edit-btn').addEventListener('click', () => {
      const target = DATA.topics.find(item => item.id === topic.id) || topic;
      openEditOverlay(target);
    });
    card.querySelector('[data-move-direction="up"]').addEventListener('click', () => moveTopic(topic, 'up'));
    card.querySelector('[data-move-direction="down"]').addEventListener('click', () => moveTopic(topic, 'down'));
    card.querySelector('.card-delete-btn').addEventListener('click', () => deleteSingleTopic(topic));

    const expandBtn = card.querySelector('.expand-btn');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        const list = card.querySelector('#' + expandBtn.dataset.target);
        const collapsed = list.classList.toggle('collapsed');
        expandBtn.textContent = collapsed ? '展开' : '收起';
      });
    }

    const imageExpandBtn = card.querySelector('.image-expand-btn');
    if (imageExpandBtn) {
      imageExpandBtn.addEventListener('click', () => {
        const grid = card.querySelector('#' + imageExpandBtn.dataset.target);
        const collapsed = grid.classList.toggle('collapsed');
        imageExpandBtn.textContent = collapsed ? '展开图片' : '收起图片';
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
          '<div class="date-title">' + esc(formatDateLabel(date)) + '</div>' +
          '<div class="date-count">' + topics.length + ' 条热点</div>' +
          '<div class="date-actions">' +
            '<button class="danger-btn date-delete" type="button" data-date="' + escapeAttr(date) + '" title="删除当天全部热点">' + SVG.trash + ' 删除当天</button>' +
            '<button class="date-report-link date-report-json" type="button">导出全量 ZIP</button>' +
            '<button class="date-report-link date-report-csv" type="button">导出 CSV</button>' +
          '</div>' +
        '</div>' +
        '<div class="topic-grid"></div>';

      const grid = section.querySelector('.topic-grid');
      topics.forEach(topic => grid.appendChild(buildCard(topic, cardIndex++)));
      section.querySelector('.date-report-json').addEventListener('click', () => exportFilteredReport(topics, date, 'zip'));
      section.querySelector('.date-report-csv').addEventListener('click', () => exportFilteredReport(topics, date, 'csv'));
      section.querySelector('.date-delete').addEventListener('click', () => deleteDateTopics(date));
      listEl.appendChild(section);
    }
  }

  function csvCell(value) {
    return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const CSV_HEADER = ['ID', '热点话题', '来源', '笔记形式', '日期', '日期标签', '热度', '内容类型', '推荐星级', '优先级排名', '优先级说明', '内容简述', '改编建议', '视频链接', '参考链接', '图片数据', '图片缩略图', '创建时间', '更新时间'];

  function buildCsvText(rows) {
    return [CSV_HEADER, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
  }

  function downloadCsv(rows, filename) {
    downloadBlob(new Blob(['\ufeff' + buildCsvText(rows)], { type: 'text/csv;charset=utf-8' }), filename);
  }

  function topicToExportRecord(topic) {
    const images = Array.isArray(topic.images) ? topic.images : [];
    return {
      id: String(topic.id || ''),
      topicName: String(topic.topicName || ''),
      source: normalizeSource(topic.source),
      sourceLabel: sourceName(topic.source),
      noteFormat: String(topic.noteFormat || ''),
      date: String(topic.date || ''),
      dateLabel: String(topic.dateLabel || formatDateLabel(topic.date)),
      heat: String(topic.heat || ''),
      authorTags: normalizeTags(topic.authorTags),
      recommendationRating: Number.isInteger(topic.recommendationRating) && topic.recommendationRating >= 1 && topic.recommendationRating <= 5 ? topic.recommendationRating : null,
      priorityRank: Number.isInteger(topic.priorityRank) && topic.priorityRank > 0 ? topic.priorityRank : null,
      priorityReason: String(topic.priorityReason || ''),
      contentBrief: String(topic.contentBrief || ''),
      adaptation: String(topic.adaptation || ''),
      videoUrl: String(topic.videoUrl || ''),
      refLinks: getUniqueTopicLinks(topic),
      images: images.filter(image => image && image.url).map(image => ({
        id: String(image.id || ''),
        url: String(image.url),
        thumbUrl: String(image.thumbUrl || ''),
      })),
      createdAt: String(topic.createdAt || ''),
      updatedAt: String(topic.updatedAt || ''),
    };
  }

  function topicToCsvRow(topic) {
    const record = topicToExportRecord(topic);
    return [
      record.id,
      record.topicName,
      record.sourceLabel,
      record.noteFormat,
      record.date,
      record.dateLabel,
      record.heat,
      record.authorTags.join('/'),
      record.recommendationRating ? record.recommendationRating + '星' : '',
      record.priorityRank ? String(record.priorityRank) : '',
      record.priorityReason.replace(/\n/g, ' | '),
      record.contentBrief.replace(/\n/g, ' | '),
      record.adaptation.replace(/\n/g, ' | '),
      record.videoUrl,
      record.refLinks.join(' '),
      record.images.map(image => image.url).join(' '),
      record.images.map(image => image.thumbUrl || image.url).join(' '),
      record.createdAt,
      record.updatedAt,
    ];
  }

  function buildExportPayload(topics, scope) {
    return {
      app: '和平精英热点话题分析',
      format: 'hotspot-topics-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      scope,
      count: topics.length,
      topics: topics.map(topicToExportRecord),
    };
  }

  function crc32(bytes) {
    if (!crc32.table) {
      crc32.table = new Uint32Array(256);
      for (let i = 0; i < 256; i += 1) {
        let value = i;
        for (let j = 0; j < 8; j += 1) {
          value = value & 1 ? (0xedb88320 ^ (value >>> 1)) >>> 0 : value >>> 1;
        }
        crc32.table[i] = value;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = crc32.table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zipDateTime(date) {
    const value = date instanceof Date ? date : new Date();
    return {
      time: ((value.getHours() & 31) << 11) | ((value.getMinutes() & 63) << 5) | ((value.getSeconds() / 2) & 31),
      date: (((value.getFullYear() - 1980) & 127) << 9) | (((value.getMonth() + 1) & 15) << 5) | (value.getDate() & 31),
    };
  }

  function textBytes(text) {
    return new TextEncoder().encode(String(text == null ? '' : text));
  }

  function dataUrlToBytes(value) {
    const text = String(value || '');
    const match = text.match(/^data:([^;,]+)?(;base64)?,(.*)$/is);
    if (!match) return null;
    const mime = String(match[1] || 'application/octet-stream').toLowerCase();
    let binary;
    try {
      binary = match[2] ? atob(match[3]) : decodeURIComponent(match[3]);
    } catch (error) {
      return null;
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    let ext = 'img';
    if (mime.indexOf('png') >= 0) ext = 'png';
    else if (mime.indexOf('jpeg') >= 0 || mime.indexOf('jpg') >= 0) ext = 'jpg';
    else if (mime.indexOf('gif') >= 0) ext = 'gif';
    else if (mime.indexOf('webp') >= 0) ext = 'webp';
    return { bytes, ext };
  }

  function safeFileName(value) {
    return String(value || 'image').replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 60) || 'image';
  }

  function createZip(entries) {
    const parts = [];
    const central = [];
    const stamp = zipDateTime(new Date());
    let offset = 0;

    entries.forEach(entry => {
      const name = textBytes(entry.name);
      const data = entry.data instanceof Uint8Array ? entry.data : textBytes(entry.data);
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(6, 0x0800, true);
      localView.setUint16(8, 0, true);
      localView.setUint16(10, stamp.time, true);
      localView.setUint16(12, stamp.date, true);
      localView.setUint32(14, crc, true);
      localView.setUint32(18, data.length, true);
      localView.setUint32(22, data.length, true);
      localView.setUint16(26, name.length, true);
      localView.setUint16(28, 0, true);
      local.set(name, 30);
      parts.push(local, data);

      const directory = new Uint8Array(46 + name.length);
      const dirView = new DataView(directory.buffer);
      dirView.setUint32(0, 0x02014b50, true);
      dirView.setUint16(4, 20, true);
      dirView.setUint16(6, 20, true);
      dirView.setUint16(8, 0x0800, true);
      dirView.setUint16(10, 0, true);
      dirView.setUint16(12, stamp.time, true);
      dirView.setUint16(14, stamp.date, true);
      dirView.setUint32(16, crc, true);
      dirView.setUint32(20, data.length, true);
      dirView.setUint32(24, data.length, true);
      dirView.setUint16(28, name.length, true);
      dirView.setUint16(30, 0, true);
      dirView.setUint16(32, 0, true);
      dirView.setUint16(34, 0, true);
      dirView.setUint16(36, 0, true);
      dirView.setUint32(38, 0, true);
      dirView.setUint32(42, offset, true);
      directory.set(name, 46);
      central.push(directory);
      offset += local.length + data.length;
    });

    const centralSize = central.reduce((total, item) => total + item.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(4, 0, true);
    endView.setUint16(6, 0, true);
    endView.setUint16(8, entries.length, true);
    endView.setUint16(10, entries.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    endView.setUint16(20, 0, true);

    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  function buildImageEntries(topics) {
    const entries = [];
    const used = new Set();
    topics.forEach((topic, topicIndex) => {
      const record = topicToExportRecord(topic);
      record.images.forEach((image, imageIndex) => {
        const parsed = dataUrlToBytes(image.url);
        if (!parsed) return;
        const prefix = String(topicIndex + 1).padStart(2, '0') + '_' + safeFileName(record.topicName || 'topic');
        let name = 'images/' + prefix + '_' + (imageIndex + 1) + '.' + parsed.ext;
        let duplicate = 2;
        while (used.has(name)) {
          name = 'images/' + prefix + '_' + (imageIndex + 1) + '_' + duplicate + '.' + parsed.ext;
          duplicate += 1;
        }
        used.add(name);
        entries.push({ name, data: parsed.bytes });
      });
    });
    return entries;
  }

  function downloadBackupZip(topics, filename, scope) {
    const payload = buildExportPayload(topics, scope);
    const csvText = '\ufeff' + buildCsvText(topics.map(topicToCsvRow));
    const imageEntries = buildImageEntries(topics);
    const entries = [
      { name: 'hotspot-topics.json', data: textBytes(JSON.stringify(payload, null, 2)) },
      { name: 'hotspot-topics.csv', data: textBytes(csvText) },
      ...imageEntries,
    ];
    downloadBlob(createZip(entries), filename);
    return imageEntries.length;
  }

  function exportTopics() {
    const filtered = filterTopics();
    if (filtered.length === 0) {
      showToast('没有可导出的热点');
      return;
    }
    const imageCount = downloadBackupZip(filtered, '和平精英热点全量备份_' + new Date().toISOString().slice(0, 10) + '.zip', '当前筛选');
    showToast('已导出 ZIP：' + filtered.length + ' 条热点、' + imageCount + ' 张图片');
  }

  function exportTopicsCsv() {
    const filtered = filterTopics();
    if (filtered.length === 0) {
      showToast('没有可导出的热点');
      return;
    }
    downloadCsv(filtered.map(topicToCsvRow), '和平精英热点导出_' + new Date().toISOString().slice(0, 10) + '.csv');
    showToast('已导出 ' + filtered.length + ' 条热点 CSV');
  }

  function exportFilteredReport(topics, date, format) {
    if (!Array.isArray(topics) || topics.length === 0) {
      showToast('没有可导出的热点');
      return;
    }
    if (format === 'csv') {
      downloadCsv(topics.map(topicToCsvRow), '和平精英热点报告_' + date + '.csv');
      showToast('已导出 ' + topics.length + ' 条热点报告 CSV');
      return;
    }
    const imageCount = downloadBackupZip(topics, '和平精英热点报告_' + date + '.zip', date);
    showToast('已导出 ZIP：' + topics.length + ' 条热点、' + imageCount + ' 张图片');
  }

  async function requestDelete(payload) {
    return await window.CloudAdapter.deleteTopic(payload);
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
      const deleted = await requestDelete({ date });
      applyDeleted(ids, date);
      showToast('已删除 ' + (Number(deleted) || ids.length) + ' 条热点');
    } catch (error) {
      showToast(error.message || '删除失败，请稍后重试');
    }
  }

  async function moveTopic(topic, direction) {
    try {
      const result = await window.CloudAdapter.moveTopic({ id: topic.id, direction });
      if (!result || !result.moved) {
        showToast((result && result.reason) || '无法移动该热点');
        return;
      }
      await loadData();
      showToast(direction === 'up' ? '已上移' : '已下移');
    } catch (error) {
      showToast(error.message || '移动失败，请稍后重试');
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

    editingImages.forEach((image, index) => {
      const item = document.createElement('div');
      item.className = 'preview-item';
      item.innerHTML =
        '<img src="' + escapeAttr(safeAttrUrl(image.thumbUrl || image.url, true)) + '" alt="已有图片">' +
        '<button class="preview-remove" type="button" aria-label="移除已有图片">×</button>';
      item.querySelector('.preview-remove').addEventListener('click', () => {
        editingImages.splice(index, 1);
        renderImagePreview();
      });
      preview.appendChild(item);
    });

    selectedFiles.forEach((file, index) => {
      const url = URL.createObjectURL(file);
      previewUrls.push(url);
      const item = document.createElement('div');
      item.className = 'preview-item';
      item.innerHTML =
        '<img src="' + escapeAttr(safeAttrUrl(url, false, true)) + '" alt="' + escapeAttr(file.name) + '">' +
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
      if (ALLOWED_IMAGE_TYPES.indexOf(String(file.type || '').toLowerCase()) < 0) {
        errors.push('仅支持 JPG / PNG / WEBP / GIF 图片');
        return;
      }
      if (editingImages.length + selectedFiles.length >= MAX_IMAGES) {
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
    editingTopic = null;
    editingImages = [];
    clearErrors();
    renderTagPicker();
    renderStarPicker();
    renderImagePreview();
    $('uploadTitle').textContent = '上传热点';
    $('uploadSubmit').textContent = '上传热点';
    $('fImages').accept = ALLOWED_IMAGE_TYPES.join(',');
    $('aiHint').textContent = '粘贴视频链接后点击 AI，自动填写热点话题、热度与方向拆解';
  }

  function openUploadOverlay() {
    resetUploadForm();
    $('fDate').value = todayString();
    $('uploadOverlay').classList.add('show');
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('fVideoUrl').focus(), 60);
  }

  function openEditOverlay(topic) {
    resetUploadForm();
    editingTopic = topic;
    editingImages = (topic.images || []).map(image => ({
      id: image.id,
      url: image.url,
      thumbUrl: image.thumbUrl || image.url,
    }));
    $('fTopicName').value = topic.topicName || '';
    $('fVideoUrl').value = topic.videoUrl || '';
    $('fSource').value = normalizeSource(topic.source);
    $('fNoteFormat').value = ['视频', '图文', '图文/视频皆可'].includes(topic.noteFormat) ? topic.noteFormat : '图文/视频皆可';
    $('fDate').value = topic.date || todayString();
    $('fHeat').value = topic.heat || '';
    selectedTags = new Set(normalizeTags(topic.authorTags));
    selectedStar = topic.recommendationRating || 0;
    renderStarPicker();
    $('fBrief').value = topic.contentBrief || '';
    $('fAdaptation').value = topic.adaptation || '';
    $('fRefLinks').value = (topic.refLinks || []).join('\n');
    renderTagPicker();
    renderImagePreview();
    $('uploadTitle').textContent = '编辑热点';
    $('uploadSubmit').textContent = '保存修改';
    $('uploadOverlay').classList.add('show');
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('fTopicName').focus(), 60);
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
    $('uploadSubmit').textContent = submitting
      ? (editingTopic ? '保存中...' : '上传中...')
      : (editingTopic ? '保存修改' : '上传热点');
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
      ? '正在分析视频链接并提炼创作灵感...'
      : '粘贴视频链接后点击 AI，自动填写热点话题、热度与方向拆解';
  }

  function applyAiSuggestions(suggestions) {
    const data = suggestions && typeof suggestions === 'object' ? suggestions : {};
    if (data.topicName) $('fTopicName').value = String(data.topicName);
    if (data.heat) $('fHeat').value = String(data.heat);
    if (data.contentBrief) $('fBrief').value = String(data.contentBrief);
    $('aiHint').textContent = '已填写热点话题、热度与方向拆解，其他字段请手动确认';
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
      const payload = await window.CloudAdapter.analyzeVideo(videoUrl);
      applyAiSuggestions(payload.suggestions || {});
      if (payload.source) $('fSource').value = normalizeSource(payload.source);
      successHint = $('aiHint').textContent
        + (payload.source ? '；来源按链接自动识别' : '')
        + (payload.pageContextFetched ? '（已读取链接页面信息）' : '（未读取到页面信息）');
      showToast('AI 已完成热点灵感分析');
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
      authorTags: normalizeTags([...selectedTags]),
      recommendationRating: selectedStar || null,
      contentBrief: $('fBrief').value.trim(),
      adaptation: $('fAdaptation').value.trim(),
      videoUrl,
      refLinks: extractUrls($('fRefLinks').value),
      images: editingImages.slice(),
      priorityRank: editingTopic ? (editingTopic.priorityRank == null ? null : editingTopic.priorityRank) : null,
      priorityReason: editingTopic ? String(editingTopic.priorityReason || '') : '',
    };
  }

  async function uploadImages(files) {
    return await window.CloudAdapter.uploadImages(files);
  }

  async function saveTopic(payload) {
    if (editingTopic) {
      payload.id = editingTopic.id;
      payload.createdAt = editingTopic.createdAt;
      const topic = await window.CloudAdapter.updateTopic(payload);
      const index = DATA.topics.findIndex(item => item.id === editingTopic.id);
      return normalizeTopic(topic, index >= 0 ? index : DATA.topics.length);
    }
    const topic = await window.CloudAdapter.postTopic(payload);
    return normalizeTopic(topic, DATA.topics.length);
  }

  async function handleUploadSubmit(event) {
    event.preventDefault();
    const payload = collectPayload();
    if (!payload) return;

    setSubmitting(true);
    try {
      if (selectedFiles.length > 0) {
        showUploadProgress('正在上传 ' + selectedFiles.length + ' 张图片...');
        const uploaded = await uploadImages(selectedFiles);
        payload.images = (payload.images || []).concat(uploaded);
      }

      showUploadProgress(editingTopic ? '正在保存修改...' : '正在上传热点...');
      const saved = await saveTopic(payload);

      if (editingTopic) {
        const index = DATA.topics.findIndex(item => item.id === editingTopic.id);
        if (index >= 0) DATA.topics[index] = saved;
        else DATA.topics.unshift(saved);
      } else {
        DATA.topics.unshift(saved);
        DATA.allAuthorTags = normalizeTags([...DATA.allAuthorTags, ...saved.authorTags]);
      }
      DATA.topics.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
        || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        || String(a.id).localeCompare(String(b.id)));
      DATA.totalTopics = DATA.topics.length;
      DATA.lastUpdated = formatTimestamp(new Date().toISOString());

      activeTab = 'all';
      activeCats.clear();
      searchQ = '';
      selDate = saved.date;
      $('searchInput').value = '';
      renderAll();

      closeUploadOverlay();
      showToast((editingTopic ? '保存成功：' : '上传成功：') + saved.topicName);
    } catch (error) {
      showToast(error.message || (editingTopic ? '保存失败，请稍后重试' : '上传失败，请稍后重试'));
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
  $('exportCsvBtn').addEventListener('click', exportTopicsCsv);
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
