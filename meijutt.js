// meijutt.cc（美剧天堂）自定义 JS 蜘蛛
//
// 站点结构（均为静态页，无 Cloudflare、无 JS 校验）：
//   首页        /                       轮播 6 张 + 最近连载文字榜 + 每日更新
//   新剧榜      /topiclist/1.html        有图卡片，可翻页 /topiclist/1-{page}.html（最大 7 页，32 条/页）
//   分类频道    /mjtt/{1-6}.html         魔幻科幻/灵异惊悚/都市情感/犯罪历史/选秀综艺/动漫卡通（无翻页，30-40 条）
//   最近更新    /new100.html             文字榜 100 条（无图）
//   全部连载    /allstate.html           20 条
//   2026 热播   /2026meijutop.html       79 条
//   详情        /meijutt/{id}.html       h1 名称 / o_big_img_bg_b 内 data-src 海报 / des 简介 / play_1..5 线路
//   播放        /meijuplay/{id}-{line}-{ep}.html   页内 var now=unescape("...index.m3u8")
//
// 注意：站内搜索 search.php 有图形验证码（include/vdimgck.php），无法直接调用；
// 搜索改为抓 12 个公开列表页（约 470 部）后本地做标题匹配，只覆盖在更/热播/分类前几屏的剧。
import * as catvod from 'catvod';

const HOST = 'https://www.meijutt.cc';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const Spider = catvod.Spider;
const options = () => ({ headers: { 'User-Agent': UA, 'Referer': HOST + '/' }, timeout: 20000 });

const CLASSES = [
  { type_id: 'topic', type_name: '新剧榜' },
  { type_id: 'new100', type_name: '最近更新' },
  { type_id: 'hot2026', type_name: '2026热播' },
  { type_id: 'onair', type_name: '连载中' },
  { type_id: 'c1', type_name: '魔幻科幻' },
  { type_id: 'c2', type_name: '灵异惊悚' },
  { type_id: 'c3', type_name: '都市情感' },
  { type_id: 'c4', type_name: '犯罪历史' },
  { type_id: 'c5', type_name: '选秀综艺' },
  { type_id: 'c6', type_name: '动漫卡通' }
];

// 站内 search.php 有图形验证码，改为抓这些公开列表页后本地做标题匹配
const SEARCH_PAGES = [
  '/new100.html', '/alltop_hit.html', '/2026meijutop.html', '/allstate.html', '/jijiangkaibo.html',
  '/topiclist/1.html',
  '/mjtt/1.html', '/mjtt/2.html', '/mjtt/3.html', '/mjtt/4.html', '/mjtt/5.html', '/mjtt/6.html'
];

function unesc(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function absUrl(u) {
  if (!u) return '';
  u = unesc(u.trim());
  if (u.indexOf('//') === 0) return 'https:' + u;
  if (u.indexOf('http') === 0) return u;
  return HOST + u;
}

// 通用列表解析：以 /meijutt/{id}.html 链接为锚点；同一 id 先出现无图无名的记录时，
// 由后面带图/带名的记录补全（首页轮播用 alt，分类卡片用 title，文字榜只有 title）。
function parseList(html) {
  if (!html) return [];
  const map = {};
  const order = [];
  const re = /<a\b([^>]*href="\/meijutt\/(\d+)\.html"[^>]*)>([\s\S]{0,400}?)<\/a>/g;
  let m;
  while ((m = re.exec(html))) {
    const vid = '/meijutt/' + m[2] + '.html';
    if (!map[vid]) {
      map[vid] = { vod_id: vid, vod_name: '', vod_pic: '', vod_remarks: '' };
      order.push(vid);
    }
    const o = map[vid];
    if (!o.vod_name) {
      let t = /title="([^"]*)"/.exec(m[1]);
      if (!t) t = /alt="([^"]*)"/.exec(m[3]);
      if (t) {
        const v = unesc(t[1]).trim();
        if (v) o.vod_name = v;
      }
    }
    if (!o.vod_pic) {
      const p = /<img[^>]*(?:data-src|data-original|src)="(https?:\/\/[^"]+)"/.exec(m[3]);
      if (p) o.vod_pic = p[1];
    }
  }
  const list = [];
  for (let i = 0; i < order.length; i++) {
    const v = map[order[i]];
    if (!v.vod_name) continue;
    list.push(v);
  }
  return list;
}

// 首页优先展示有海报的条目
function sortPicFirst(list) {
  const withPic = [];
  const noPic = [];
  list.forEach(function (v) { (v.vod_pic ? withPic : noPic).push(v); });
  return withPic.concat(noPic);
}

function catUrl(tid, page) {
  const p = Number(page) || 1;
  if (tid === 'new100') return HOST + '/new100.html';
  if (tid === 'hot2026') return HOST + '/2026meijutop.html';
  if (tid === 'onair') return HOST + '/allstate.html';
  if (tid === 'topic') {
    return p <= 1 ? (HOST + '/topiclist/1.html') : (HOST + '/topiclist/1-' + p + '.html');
  }
  const n = String(tid).replace(/^c/, '');
  return HOST + '/mjtt/' + n + '.html';
}

function pageCountOf(tid, html) {
  if (tid === 'topic') {
    const nums = [];
    const re = /\/topiclist\/1-(\d+)\.html/g;
    let m;
    while ((m = re.exec(html || ''))) nums.push(parseInt(m[1], 10));
    return nums.length ? Math.max.apply(null, nums) : 1;
  }
  return 1;
}

function buildDetail(id, html) {
  html = html || '';
  const nameM = /<h1[^>]*>([^<]+)<\/h1>/.exec(html);
  const name = nameM ? unesc(nameM[1]).trim() : '';

  let pic = '';
  const picM = /<div class="o_big_img_bg_b">[\s\S]{0,400}?data-src="([^"]+)"/.exec(html) ||
               /class="lazy-img"[^>]*data-src="([^"]+)"/.exec(html);
  if (picM) pic = absUrl(picM[1]);

  let remark = '';
  const r2 = /<font color="#00A6FF">([^<]*(?:本季终|已完结|完结|连载)[^<]*)<\/font>/.exec(html);
  const r1 = /<span>共(\d+)集<\/span>/.exec(html);
  if (r2) remark = unesc(r2[1]).trim();
  else if (r1) remark = '共' + r1[1] + '集';

  let desc = '';
  const d1 = /<div class="des">([\s\S]*?)<\/div>/.exec(html);
  if (d1) {
    desc = unesc(d1[1].replace(/<\/(p|div|br)>/g, '\n').replace(/<[^>]+>/g, ''))
      .replace(/剧情介绍[：:]\s*/, '')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }
  if (!desc) {
    const md = /name="description" content="([^"]*)"/.exec(html);
    if (md) desc = unesc(md[1]).trim();
  }

  // 线路名：<label class="playIco_xxx current">无尽视频<em>[7]</em></label>
  const tabs = [];
  const tabRe = /<label class="playIco_[^"]*"[^>]*>([^<]*)<em>/g;
  let tm;
  while ((tm = tabRe.exec(html))) {
    const t = unesc(tm[1]).trim();
    if (t) tabs.push(t);
  }

  // 播放块：<div class="tabs-list" id="play_1"> … <ul id="vlink_1">…</ul>
  const playFrom = [];
  const playUrl = [];
  const blkRe = /id="play_(\d+)">([\s\S]*?)<\/ul>/g;
  let bm;
  let idx = 0;
  while ((bm = blkRe.exec(html))) {
    const body = bm[2];
    const eps = [];
    const seenE = {};
    const epRe = /<a[^>]*title="([^"]*)"[^>]*href="(\/meijuplay\/[^"]+\.html)"[^>]*>/g;
    let em;
    while ((em = epRe.exec(body))) {
      const u = em[2];
      if (seenE[u]) continue;
      seenE[u] = 1;
      const label = unesc(em[1]).trim() || ('第' + (eps.length + 1) + '集');
      eps.push(label + '$' + HOST + u);
    }
    const lineName = tabs[idx] || ('线路' + (idx + 1));
    idx++;
    if (!eps.length) continue;
    playFrom.push(lineName);
    playUrl.push(eps.join('#'));
  }

  return {
    vod_id: id,
    vod_name: name,
    vod_pic: pic,
    vod_remarks: remark,
    vod_content: desc,
    vod_play_from: playFrom.join('$$$'),
    vod_play_url: playUrl.join('$$$')
  };
}

// 播放页：var now=unescape("https%3A%2F%2F...index.m3u8");
function buildPlayer(html) {
  const header = { 'User-Agent': UA, 'Referer': HOST + '/' };
  const m = /var\s+now\s*=\s*unescape\("([^"]+)"\)/.exec(html || '');
  if (m) {
    let url = '';
    try { url = decodeURIComponent(m[1]); } catch (e) { url = m[1]; }
    if (url) return { url: url, parse: 0, header: header };
  }
  const m2 = /(https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)/.exec(html || '');
  if (m2) return { url: m2[1], parse: 0, header: header };
  return null;
}

// 首页：合并两个有图栏目，去重，海报优先
function collectHome(pages) {
  let all = [];
  for (let i = 0; i < pages.length; i++) all = all.concat(parseList(pages[i]));
  const seen = {};
  const uniq = [];
  all.forEach(function (v) {
    if (seen[v.vod_id]) return;
    seen[v.vod_id] = 1;
    uniq.push(v);
  });
  return sortPicFirst(uniq).slice(0, 60);
}

// 合并多页结果并去重
function collectAll(pages) {
  let all = [];
  for (let i = 0; i < pages.length; i++) all = all.concat(parseList(pages[i] || ''));
  const seen = {};
  const out = [];
  all.forEach(function (v) {
    if (seen[v.vod_id]) return;
    seen[v.vod_id] = 1;
    out.push(v);
  });
  return out;
}

// 关键词匹配：多个词需全部命中标题
function filterByKey(list, key) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return [];
  const words = k.split(/\s+/).filter(Boolean);
  const out = [];
  list.forEach(function (v) {
    const n = String(v.vod_name || '').toLowerCase();
    if (words.every(function (w) { return n.indexOf(w) >= 0; })) out.push(v);
  });
  return out;
}

function get(url) {
  const r = req(url, options());
  return (r && r.content) ? r.content : '';
}

const legacy = {
  init() {},
  home() { return JSON.stringify({ class: CLASSES, filters: {} }); },
  homeVod() {
    const list = collectHome([get(HOST + '/topiclist/1.html'), get(HOST + '/mjtt/1.html')]);
    return JSON.stringify({ list: list });
  },
  category(tid, pg) {
    const page = Number(pg) || 1;
    const html = get(catUrl(tid, page));
    return JSON.stringify({ page: page, pagecount: pageCountOf(tid, html), limit: 60, total: 0, list: parseList(html) });
  },
  detail(id) {
    const url = id.indexOf('http') === 0 ? id : (HOST + id);
    return JSON.stringify({ list: [buildDetail(id, get(url))] });
  },
  search(key) {
    const pages = [];
    for (let i = 0; i < SEARCH_PAGES.length; i++) pages.push(get(HOST + SEARCH_PAGES[i]));
    return JSON.stringify({ list: filterByKey(collectAll(pages), key) });
  },
  play(flag, id) {
    const url = id.indexOf('http') === 0 ? id : (HOST + id);
    const player = buildPlayer(get(url));
    return player ? JSON.stringify(player) : '';
  }
};

let modern = null;
if (typeof Spider === 'function') {
  modern = class MeiJuTianTang extends Spider {
    async fetch(url) {
      const r = await this.net.req(url, options());
      return r && r.content ? r.content : '';
    }
    homeContent(filter) { return { class: CLASSES, filters: {} }; }
    async homeVideoContent() {
      const a = await this.fetch(HOST + '/topiclist/1.html');
      const b = await this.fetch(HOST + '/mjtt/1.html');
      return { list: collectHome([a, b]) };
    }
    async categoryContent(tid, pg) {
      const page = Number(pg) || 1;
      const html = await this.fetch(catUrl(tid, page));
      return { page: page, pagecount: pageCountOf(tid, html), limit: 60, total: 0, list: parseList(html) };
    }
    async detailContent(ids) {
      const id = Array.isArray(ids) ? ids[0] : ids;
      const url = id.indexOf('http') === 0 ? id : (HOST + id);
      return { list: [buildDetail(id, await this.fetch(url))] };
    }
    async searchContent(key) {
      const self = this;
      const tasks = SEARCH_PAGES.map(function (p) {
        return self.fetch(HOST + p).catch(function () { return ''; });
      });
      const pages = await Promise.all(tasks);
      return { list: filterByKey(collectAll(pages), key) };
    }
    async playerContent(flag, id) {
      const url = id.indexOf('http') === 0 ? id : (HOST + id);
      return buildPlayer(await this.fetch(url)) || {};
    }
  };
}

export default modern || legacy;
