// zip0.com（ZIP0）自定义 JS 蜘蛛
// 结构：分类 /category/{movie|tv|short|variety|documentary|sports}?page={n}（服务端渲染，单页约 120 条）
//      详情/播放 /watch?source={源}&id={id}&episode=1
//          页面 RSC 数据内含 {id,source,sourceName,title,poster,year,remarks,category,area,score,description,
//          episodes:[{name:"第01集",url:"https://...m3u8"}]}，整套剧集一次给全，直接取明文 m3u8
//      搜索 /api/videos/search?query={key}&page=1&limit=50（官方公开只读 API，无需认证）
import * as catvod from 'catvod';

const HOST = 'https://zip0.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const Spider = catvod.Spider;
const options = () => ({ headers: { 'User-Agent': UA, 'Referer': HOST + '/' }, timeout: 20000 });

const CLASSES = [
  { type_id: 'movie', type_name: '电影' },
  { type_id: 'tv', type_name: '电视剧' },
  { type_id: 'short', type_name: '短剧' },
  { type_id: 'variety', type_name: '综艺' },
  { type_id: 'documentary', type_name: '纪录片' },
  { type_id: 'sports', type_name: '体育' }
];

function unesc(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return unesc(String(s == null ? '' : s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// /watch?source=mdzy&id=16302&episode=1  →  vod_id = "mdzy|16302"
function makeId(href) {
  const h = String(href).replace(/&amp;/g, '&');
  const s = /[?&]source=([^&"']+)/.exec(h);
  const i = /[?&]id=([^&"']+)/.exec(h);
  if (!s || !i) return '';
  return s[1] + '|' + i[1];
}

function splitId(id) {
  const i = String(id).indexOf('|');
  if (i < 0) return null;
  return { source: String(id).slice(0, i), vid: String(id).slice(i + 1) };
}

function watchUrl(source, vid) {
  return HOST + '/watch?source=' + encodeURIComponent(source) + '&id=' + encodeURIComponent(vid) + '&episode=1';
}

// 列表：<article class="video-card"><a aria-label="播放 {名}" href="/watch?source=..&id=..&episode=1"
//       class="video-card__poster-link"><img ... src="{封面}"/> ... <span class="video-card__remarks">{备注}</span>
function parseList(html) {
  const list = [];
  const seen = {};
  const blocks = String(html).split('<article class="video-card"');
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const href = /href="(\/watch\?[^"]*)"/.exec(b);
    if (!href) continue;
    const id = makeId(href[1]);
    if (!id || seen[id]) continue;
    seen[id] = 1;
    const label = /aria-label="播放 ([^"]*)"/.exec(b);
    const img = /<img[^>]*src="([^"]+)"/.exec(b);
    const rem = /class="video-card__remarks">([^<]*)</.exec(b);
    let name = label ? unesc(label[1]).trim() : '';
    if (!name) {
      const t = /class="video-card__title"[^>]*>([^<]*)</.exec(b);
      name = t ? unesc(t[1]).trim() : '';
    }
    list.push({
      vod_id: id,
      vod_name: name,
      vod_pic: img ? unesc(img[1]) : '',
      vod_remarks: rem ? unesc(rem[1]).trim() : ''
    });
  }
  return list;
}

function pageCount(html, page, listLen) {
  // 站点不暴露总页数：有内容就允许继续翻，翻到空页自然停
  const n = listLen != null ? listLen : (String(html).split('<article class="video-card"').length - 1);
  return n > 0 ? page + 1 : page;
}

// 页面 RSC 数据里的主对象：
// $R[16]={id:"16302",source:"mdzy",sourceName:"线路 7",title:"庆余年",poster:"...",year:"2019",
//         remarks:"全46集",category:"国产剧",area:"...",language:"...",score:"7.9",episodeCount:46,
//         updatedAt:"...",description:"...",actors:"...",director:"...",episodes:[{name:"第01集",url:"..."}]}
function buildDetail(id, html) {
  const out = { vod_id: id };
  const head = /\{id:"(\d+)",source:"([^"]*)",sourceName:"([^"]*)",title:"((?:[^"\\]|\\.)*)"/.exec(html);
  if (head) {
    out.vod_name = unesc(head[4]);
  }
  const poster = /",poster:"((?:[^"\\]|\\.)*)"/.exec(html);
  if (poster) out.vod_pic = unesc(poster[1]);
  const year = /\{id:"\d+",source:"[^"]*",sourceName:"[^"]*",title:"(?:[^"\\]|\\.)*",poster:"(?:[^"\\]|\\.)*",year:"([^"]*)"/.exec(html);
  if (year) out.vod_year = year[1];
  const rem = /,remarks:"((?:[^"\\]|\\.)*)"/.exec(html);
  if (rem) out.vod_remarks = unesc(rem[1]);
  const area = /,area:"([^"]*)"/.exec(html);
  if (area) out.vod_area = area[1];
  const cat = /,category:"([^"]*)"/.exec(html);
  if (cat) out.type_name = cat[1];
  const score = /,score:"([^"]*)"/.exec(html);
  if (score) out.vod_douban_score = score[1];
  const director = /,director:"([^"]*)"/.exec(html);
  if (director) out.vod_director = director[1];
  const actors = /,actors:"([^"]*)"/.exec(html);
  if (actors) out.vod_actor = actors[1];
  const desc = /,description:"((?:[^"\\]|\\.)*)"/.exec(html);
  if (desc) out.vod_content = stripTags(desc[1]).slice(0, 600);
  if (!out.vod_content) {
    const og = /name="description" content="([^"]*)"/.exec(html);
    if (og) out.vod_content = stripTags(og[1]).slice(0, 600);
  }

  // 剧集：episodes:$R[n]=[{name:"第01集",url:"https://...m3u8"},...]
  const eps = [];
  const epRe = /\{name:"([^"]*)",url:"([^"]*)"\}/g;
  let m;
  let started = false;
  const startIdx = html.indexOf('episodes:');
  const scope = startIdx >= 0 ? html.slice(startIdx, startIdx + 200000) : html;
  while ((m = epRe.exec(scope))) {
    if (!started) started = true;
    if (started) eps.push(m[1] + '$' + m[2]);
    if (eps.length > 500) break;
  }

  out.vod_play_from = 'ZIP0';
  out.vod_play_url = eps.join('#');
  return out;
}

function parseSearch(json) {
  const list = [];
  let obj = null;
  try { obj = JSON.parse(json); } catch (e) { obj = null; }
  if (!obj || !Array.isArray(obj.data)) return list;
  obj.data.forEach(function (v) {
    const id = makeId(v.url || '');
    if (!id) return;
    list.push({
      vod_id: id,
      vod_name: v.title || '',
      vod_pic: '',
      vod_remarks: [v.year, v.remarks].filter(Boolean).join(' · ')
    });
  });
  return list;
}

function get(url) {
  const r = req(url, options());
  return (r && r.content) ? r.content : '';
}

const legacy = {
  init() {},
  home() { return JSON.stringify({ class: CLASSES, filters: {} }); },
  homeVod() {
    const html = get(HOST + '/category/movie');
    return JSON.stringify({ list: parseList(html) });
  },
  category(tid, pg) {
    const page = Number(pg) || 1;
    const html = get(HOST + '/category/' + tid + '?page=' + page);
    const list = parseList(html);
    return JSON.stringify({ page: page, pagecount: pageCount(html, page, list.length), limit: 120, total: 0, list: list });
  },
  detail(id) {
    const p = splitId(id);
    if (!p) return JSON.stringify({ list: [] });
    return JSON.stringify({ list: [buildDetail(id, get(watchUrl(p.source, p.vid)))] });
  },
  search(key) {
    const url = HOST + '/api/videos/search?query=' + encodeURIComponent(key || '') + '&page=1&limit=50';
    return JSON.stringify({ list: parseSearch(get(url)) });
  },
  play(flag, id) {
    if (/^https?:\/\//.test(id)) {
      return JSON.stringify({ url: id, parse: 0, header: { 'User-Agent': UA, 'Referer': HOST + '/' } });
    }
    return '';
  }
};

let modern = null;
if (typeof Spider === 'function') {
  modern = class Zip0 extends Spider {
    async fetch(url) {
      const r = await this.net.req(url, options());
      return r && r.content ? r.content : '';
    }
    homeContent() { return { class: CLASSES, filters: {} }; }
    async homeVideoContent() { return { list: parseList(await this.fetch(HOST + '/category/movie')) }; }
    async categoryContent(tid, pg) {
      const page = Number(pg) || 1;
      const html = await this.fetch(HOST + '/category/' + tid + '?page=' + page);
      const list = parseList(html);
      return { page: page, pagecount: pageCount(html, page, list.length), limit: 120, total: 0, list: list };
    }
    async detailContent(ids) {
      const id = Array.isArray(ids) ? ids[0] : ids;
      const p = splitId(id);
      if (!p) return { list: [] };
      return { list: [buildDetail(id, await this.fetch(watchUrl(p.source, p.vid)))] };
    }
    async searchContent(key) {
      const url = HOST + '/api/videos/search?query=' + encodeURIComponent(key || '') + '&page=1&limit=50';
      return { list: parseSearch(await this.fetch(url)) };
    }
    async playerContent(flag, id) {
      if (/^https?:\/\//.test(id)) {
        return { url: id, parse: 0, header: { 'User-Agent': UA, 'Referer': HOST + '/' } };
      }
      return {};
    }
  };
}

export default modern || legacy;
