// nnyy.in（努努影院）自定义 JS 蜘蛛
// 列表 /dianying/?page=N（分类：电影/电视剧/综艺/动漫）
// 详情 /dianying/{id}.html（ep_slug 列表）
// 播放 /_gp/{id}/{ep_slug} 返回 JSON：video_plays[].play_data 即 m3u8
// 搜索 /so?q={key}
import * as catvod from 'catvod';

const HOST = 'https://nnyy.in';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const Spider = (catvod && catvod.Spider) ? catvod.Spider : null;

const CLASSES = [
  { type_id: 'dianying', type_name: '电影' },
  { type_id: 'dianshiju', type_name: '电视剧' },
  { type_id: 'zongyi', type_name: '综艺' },
  { type_id: 'dongman', type_name: '动漫' }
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

// 缩略图 /nnimg2/ 换成大图 /nnimg/（150x214 → 270x381），供电视大屏海报使用
function bigPic(u) {
  if (!u) return '';
  return String(u).replace('/nnimg2/', '/nnimg/');
}

function options() {
  return { headers: { 'User-Agent': UA, 'Referer': HOST + '/' }, timeout: 20000 };
}

// 卡片：<li><a href="/dianying/ID.html" class="thumbnail"><img data-src alt="名"><div class="countrie">…</div></a><h2><a>名</a></h2>
function parseList(html) {
  const list = [];
  const seen = {};
  const re = /<li>([\s\S]{0,1500}?)<\/li>/g;
  let m;
  while ((m = re.exec(html))) {
    const block = m[1];
    const hm = /href="(\/(?:dianying|dianshiju|zongyi|dongman)\/\d+\.html)"/.exec(block);
    if (!hm) continue;
    const vid = hm[1];
    if (seen[vid]) continue;
    seen[vid] = 1;
    const nm = /<h2>\s*<a[^>]*>([\s\S]*?)<\/a>/.exec(block);
    const pm = /<img[^>]*?(?:data-src|data-original|src)="([^"]+)"/.exec(block);
    const rm = /<div class="note">\s*<span>([\s\S]*?)<\/span>/.exec(block);
    const ym = /<span class="orange">([^<]*)<\/span>/g;
    let year = '', y;
    while ((y = ym.exec(block))) { if (/^\d{4}$/.test(y[1].trim())) { year = y[1].trim(); break; } }
    list.push({
      vod_id: vid,
      vod_name: nm ? stripTags(nm[1]) : '',
      vod_pic: pm ? bigPic(absUrl(pm[1])) : '',
      vod_remarks: rm ? stripTags(rm[1]) : (year ? year : '')
    });
  }
  return list;
}

function buildDetail(id, html) {
  const titleM = /<h1[^>]*class="product-title"[^>]*>([\s\S]*?)<\/h1>/.exec(html)
    || /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html);
  let name = titleM ? stripTags(titleM[1]) : '';
  const ym = /\((\d{4})\)/.exec(name);
  const year = ym ? ym[1] : '';
  name = name.replace(/\(\s*\d{4}\s*\)\s*$/, '').trim();

  const picM = /<img[^>]*class="[^"]*detail-img[^"]*"[^>]*src="([^"]+)"/.exec(html)
    || /<img[^>]*src="([^"]+)"[^>]*class="[^"]*detail-img[^"]*"/.exec(html)
    || /<img[^>]*src="([^"]+)"[^>]*class="[^"]*thumb[^"]*"/.exec(html);

  function field(label) {
    const re = new RegExp(label + '[：:]\\s*<span>([\\s\\S]{0,400}?)<\\/span>');
    const m = re.exec(html);
    return m ? stripTags(m[1]).replace(/\s*\/\s*/g, '/') : '';
  }
  const director = field('导演');
  const actor = field('主演');
  const typeName = field('类型');
  const area = field('制片国家/地区');

  const descM = /剧情简介[：:]\s*<span>([\s\S]*?)<\/span>/.exec(html);
  const desc = descM ? stripTags(descM[1]) : '';

  // 剧集：<li ep_slug="hd"><a href="javascript:;">HD</a></li>
  const eps = [];
  const re = /ep_slug="([^"]+)"[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  const seen = {};
  while ((m = re.exec(html))) {
    const slug = m[1];
    if (seen[slug]) continue;
    seen[slug] = 1;
    eps.push({ slug: slug, name: stripTags(m[2]) });
  }
  // 站点按倒序输出集数：纯数字集名的正序排，其它保持原顺序并把「其他」放最后
  const numbered = eps.length > 1 && eps.every(e => /^第?\s*\d+\s*[集话期]?$/.test(e.name));
  if (numbered) {
    eps.reverse();
  } else {
    eps.sort((a, b) => (a.slug === 'other' ? 1 : 0) - (b.slug === 'other' ? 1 : 0));
  }

  const vid = /\/\d+\.html$/.test(id) ? id.replace(/\.html$/, '').split('/').pop() : id;
  const playUrl = eps.length
    ? eps.map(e => e.name.replace(/\$/g, '') + '$' + '_gp/' + vid + '/' + e.slug).join('#')
    : '';

  return {
    vod_id: id,
    vod_name: name,
    vod_pic: picM ? bigPic(absUrl(picM[1])) : '',
    vod_year: year,
    vod_area: area,
    vod_actor: actor,
    vod_director: director,
    vod_content: desc,
    vod_remarks: eps.length === 1 ? 'HD' : (eps.length > 1 ? '共' + eps.length + '集' : ''),
    vod_play_from: '努努影院',
    vod_play_url: playUrl
  };
}

function buildPlayer(js) {
  if (!js) return {};
  let obj;
  try { obj = JSON.parse(js); } catch (e) {
    const u = /"play_data"\s*:\s*"([^"]+)"/.exec(js);
    if (!u) return {};
    return { parse: 0, url: u[1].replace(/\\\//g, '/'), header: { 'User-Agent': UA, 'Referer': HOST + '/' } };
  }
  const plays = (obj && obj.video_plays) || [];
  if (!plays.length) return {};
  const url = plays[0].play_data;
  if (!url) return {};
  return { parse: 0, url: String(url).replace(/\\\//g, '/'), header: { 'User-Agent': UA, 'Referer': HOST + '/' } };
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
    return JSON.stringify({ page: page, pagecount: 999, limit: 36, total: 0, list: parseList(html) });
  },
  detail(id) {
    const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
    return JSON.stringify({ list: [buildDetail(id, get(url))] });
  },
  search(key) {
    const url = HOST + '/so?q=' + encodeURIComponent(key);
    return JSON.stringify({ list: parseList(get(url)) });
  },
  play(flag, id) {
    if (!id) return '';
    const url = id.startsWith('http') ? id : HOST + '/' + id.replace(/^\/+/, '');
    return JSON.stringify(buildPlayer(get(url)));
  }
};

let modern = null;
if (typeof Spider === 'function') {
  modern = class Nnyy extends Spider {
    async fetch(url) {
      const r = await this.net.req(url, options());
      return r && r.content ? r.content : '';
    }
    homeContent() { return { class: CLASSES, filters: {} }; }
    async homeVideoContent() { return { list: parseList(await this.fetch(HOST + '/')).slice(0, 40) }; }
    async categoryContent(tid, pg) {
      const page = Number(pg) || 1;
      const url = HOST + '/' + tid + '/' + (page > 1 ? '?page=' + page : '');
      return { page: page, pagecount: 999, limit: 36, total: 0, list: parseList(await this.fetch(url)) };
    }
    async detailContent(ids) {
      const id = Array.isArray(ids) ? ids[0] : ids;
      const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
      return { list: [buildDetail(id, await this.fetch(url))] };
    }
    async searchContent(key) {
      return { list: parseList(await this.fetch(HOST + '/so?q=' + encodeURIComponent(key))) };
    }
    async playerContent(flag, id) {
      const url = id.startsWith('http') ? id : HOST + '/' + id.replace(/^\/+/, '');
      return buildPlayer(await this.fetch(url));
    }
  };
}

export default modern || legacy;
