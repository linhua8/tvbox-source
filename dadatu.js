// stonelodgeacademy.com（达达兔影院，伪装域名）自定义 JS 蜘蛛
// 分类 /movie/?page=N（movie/series/anime/variety/documentary/short/sport/other）
// 详情 /movie/{slug}.html
// 播放 /play/{slug}-{集数}.html?provider={线路}（页内 JSON-LD contentUrl 即 m3u8）
// 搜索 /search?wd={key}
import * as catvod from 'catvod';

const HOST = 'https://www.stonelodgeacademy.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const Spider = (catvod && catvod.Spider) ? catvod.Spider : null;

const CLASSES = [
  { type_id: 'movie', type_name: '电影' },
  { type_id: 'series', type_name: '剧集' },
  { type_id: 'anime', type_name: '动漫' },
  { type_id: 'variety', type_name: '综艺' },
  { type_id: 'documentary', type_name: '纪录片' },
  { type_id: 'short', type_name: '短剧' },
  { type_id: 'sport', type_name: '体育' },
  { type_id: 'other', type_name: '其他' }
];

function unesc(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return unesc(String(s == null ? '' : s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function absUrl(u) {
  u = unesc(String(u || '').trim());
  if (!u) return '';
  if (u.startsWith('//')) return 'https:' + u;
  if (u.startsWith('http')) return u;
  return HOST + (u.startsWith('/') ? u : '/' + u);
}

function options() {
  return { headers: { 'User-Agent': UA, 'Referer': HOST + '/' }, timeout: 20000 };
}

function parseList(html) {
  const list = [];
  const seen = {};
  const parts = html.split('class=\"video-card\"');
  for (let i = 1; i < parts.length; i++) {
    const block = parts[i];
    const hm = /href="(\/(?:movie|series|anime|variety|documentary|short|sport|other)\/[a-z0-9\-]+\.html)"/.exec(block);
    if (!hm) continue;
    const vid = hm[1];
    if (seen[vid]) continue;
    seen[vid] = 1;
    const tm = /<h2[^>]*class="video-title"[^>]*>([\s\S]*?)<\/h2>/.exec(block)
      || /<h3[^>]*class="video-title"[^>]*>([\s\S]*?)<\/h3>/.exec(block);
    const pm = /<img[^>]*?(?:data-src|data-original|src)="([^"]+)"/.exec(block);
    const rm = /<span class="video-episode">([\s\S]*?)<\/span>/.exec(block);
    const mm = /<p class="video-meta">([\s\S]*?)<\/p>/.exec(block);
    let remarks = rm ? stripTags(rm[1]) : '';
    if (!remarks) {
      const tm2 = /<span class="video-tag">([\s\S]*?)<\/span>/.exec(block);
      remarks = tm2 ? stripTags(tm2[1]) : '';
    }
    list.push({
      vod_id: vid,
      vod_name: tm ? stripTags(tm[1]) : '',
      vod_pic: pm ? absUrl(pm[1]) : '',
      vod_remarks: remarks,
      vod_year: mm ? (/\b(19|20)\d{2}\b/.exec(stripTags(mm[1])) || [''])[0] : ''
    });
  }
  return list;
}

function pageMax(html) {
  let mx = 1;
  const re = /[?&]page=(\d+)/g;
  let m;
  while ((m = re.exec(html))) {
    const n = parseInt(m[1], 10);
    if (n > mx) mx = n;
  }
  return mx;
}

// 播放页：线路标签 + 每个线路下的集数
function parsePlayPage(html) {
  const providers = [];
  const tabRe = /class="play-source-tab[^"]*"[^>]*>([\s\S]*?)<\/button>/g;
  let m;
  while ((m = tabRe.exec(html))) providers.push(stripTags(m[1]));

  const groups = [];
  const groupRe = /<div class="play-list-content[^"]*"\s+id="provider-(\d+)">([\s\S]*?)<\/div>\s*<\/div>/g;
  while ((m = groupRe.exec(html))) {
    const idx = parseInt(m[1], 10);
    const body = m[2];
    const eps = [];
    const epRe = /<a href="(\/play\/[^"]+)"[^>]*class="play-item[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
    let e;
    while ((e = epRe.exec(body))) {
      eps.push({ url: e[1], name: stripTags(e[2]) });
    }
    if (!eps.length) continue;
    groups.push({ name: providers[idx] || ('线路' + (idx + 1)), eps: eps });
  }
  return groups;
}

function buildDetail(id, html, playHtml) {
  const nm = /<div class="detail-info">\s*<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html) || /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html);
  const name = nm ? stripTags(nm[1]) : '';

  const pm = /<div class="detail-poster">[\s\S]{0,200}?<img[^>]*src="([^"]+)"/.exec(html)
    || /<img[^>]*class="[^"]*poster[^"]*"[^>]*src="([^"]+)"/.exec(html);

  function meta(label) {
    const re = new RegExp(label + '[：:]\\s*(?:<a[^>]*>)?([\\s\\S]{0,60}?)(?:<\\/a>)?<\\/span>');
    const m = re.exec(html);
    return m ? stripTags(m[1]) : '';
  }
  const year = meta('年份');
  const area = meta('地区');
  const typeName = meta('类型');

  const descM = /<p class="detail-desc">([\s\S]*?)<\/p>/.exec(html);
  const desc = descM ? stripTags(descM[1]) : '';

  let remarks = '';
  const rm = /<span class="text-red">([\s\S]*?)<\/span>/.exec(html);
  if (rm) remarks = stripTags(rm[1]);

  const groups = parsePlayPage(playHtml || '');
  const from = [];
  const urls = [];
  for (const g of groups) {
    from.push(g.name.replace(/\$/g, ''));
    urls.push(g.eps.map(e => e.name.replace(/\$/g, '') + '$' + e.url).join('#'));
  }

  return {
    vod_id: id,
    vod_name: name,
    vod_pic: pm ? absUrl(pm[1]) : '',
    vod_year: year,
    vod_area: area,
    vod_type: typeName,
    vod_content: desc,
    vod_remarks: remarks,
    vod_play_from: from.join('$$$'),
    vod_play_url: urls.join('$$$')
  };
}

function buildPlayer(html) {
  let u = '';
  const m = /"contentUrl"\s*:\s*"([^"]+)"/.exec(html);
  if (m) u = m[1].replace(/\\\//g, '/');
  if (!u) {
    const m2 = /https?:\\?\/\\?\/[^"']{0,160}?\.m3u8[^"']*/.exec(html);
    if (m2) u = m2[0].replace(/\\\//g, '/');
  }
  if (!u) return {};
  return { parse: 0, url: u, header: { 'User-Agent': UA, 'Referer': HOST + '/' } };
}

function get(url) {
  const r = req(url, options());
  return (r && r.content) ? r.content : '';
}

const legacy = {
  init() {},
  home() { return JSON.stringify({ class: CLASSES, filters: {} }); },
  homeVod() { return JSON.stringify({ list: parseList(get(HOST + '/')).slice(0, 40) }); },
  category(tid, pg) {
    const page = Number(pg) || 1;
    const url = HOST + '/' + tid + '/' + (page > 1 ? '?page=' + page : '');
    const html = get(url);
    return JSON.stringify({ page: page, pagecount: pageMax(html), limit: 36, total: 0, list: parseList(html) });
  },
  detail(id) {
    const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
    const html = get(url);
    // 播放页：优先用详情页里的第一条线路链接
    const lm = /href="(\/play\/[^"]+)"/.exec(html);
    const playHtml = lm ? get(HOST + lm[1]) : '';
    return JSON.stringify({ list: [buildDetail(id, html, playHtml)] });
  },
  search(key) {
    const url = HOST + '/search?wd=' + encodeURIComponent(key);
    return JSON.stringify({ list: parseList(get(url)) });
  },
  play(flag, id) {
    if (!id) return '';
    const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
    return JSON.stringify(buildPlayer(get(url)));
  }
};

let modern = null;
if (typeof Spider === 'function') {
  modern = class Dadatu extends Spider {
    async fetch(url) {
      const r = await this.net.req(url, options());
      return r && r.content ? r.content : '';
    }
    homeContent() { return { class: CLASSES, filters: {} }; }
    async homeVideoContent() { return { list: parseList(await this.fetch(HOST + '/')).slice(0, 40) }; }
    async categoryContent(tid, pg) {
      const page = Number(pg) || 1;
      const url = HOST + '/' + tid + '/' + (page > 1 ? '?page=' + page : '');
      const html = await this.fetch(url);
      return { page: page, pagecount: pageMax(html), limit: 36, total: 0, list: parseList(html) };
    }
    async detailContent(ids) {
      const id = Array.isArray(ids) ? ids[0] : ids;
      const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
      const html = await this.fetch(url);
      const lm = /href="(\/play\/[^"]+)"/.exec(html);
      const playHtml = lm ? await this.fetch(HOST + lm[1]) : '';
      return { list: [buildDetail(id, html, playHtml)] };
    }
    async searchContent(key) {
      return { list: parseList(await this.fetch(HOST + '/search?wd=' + encodeURIComponent(key))) };
    }
    async playerContent(flag, id) {
      const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
      return buildPlayer(await this.fetch(url));
    }
  };
}

export default modern || legacy;
