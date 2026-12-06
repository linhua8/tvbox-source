// haituyy.com（海兔影院）自定义 JS 蜘蛛
// 结构：
//   分类  /list-{tid}/  第1页；/list-{tid}-{page}/ 后续页（如 /list-5-2/）
//   列表卡片 <a href="/vod-ID/" title="片名"><div class="lazyload" data-original="海报">
//   详情  /vod-ID/（片名 h2.title.fs-3 / 海报 data-original / 主演导演 span / 播放列表 section.vod-play-list-box-N）
//   播放  /play-ID-sid-nid/（页内 player_aaaa.url 即 m3u8）
//   搜索  有滑块拼图验证码（/ajax/verify_slider_init + verify_check），自动化不可用，故 search 返回空
import * as catvod from 'catvod';

const HOST = 'https://www.haituyy.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const Spider = (catvod && catvod.Spider) ? catvod.Spider : null;

const CLASSES = [
  { type_id: '1', type_name: '电影' },
  { type_id: '2', type_name: '连续剧' },
  { type_id: '3', type_name: '综艺' },
  { type_id: '4', type_name: '动漫' },
  { type_id: '27', type_name: '短剧' }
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

// 列表卡片：<a href="/vod-ID/" title="片名"><div class="lazyload" data-original="海报"><div class="pic-text">…</div></a>
// 首页与列表页结构略有差异，统一按 a 标签抓取
function parseList(html) {
  const list = [];
  const seen = {};
  const re = /<a[^>]*href="(\/vod-[^"]+\/)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html))) {
    const href = m[1];
    const startTag = m[0].slice(0, m[0].indexOf('>') + 1);
    const body = m[2];
    if (seen[href]) continue;
    seen[href] = 1;
    const tm = /title="([^"]*)"/.exec(startTag);
    const pm = /data-original="([^"]+)"/.exec(body);
    // 备注：pic-text 里最后一个 span（日期/更新状态）
    let remark = '';
    const picm = /<div[^>]*class="[^"]*pic-text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(body);
    if (picm) {
      const spans = [];
      const sr = /<span[^>]*>([\s\S]*?)<\/span>/g;
      let sm;
      while ((sm = sr.exec(picm[1]))) spans.push(stripTags(sm[1]));
      remark = spans.length ? spans[spans.length - 1] : '';
    }
    list.push({
      vod_id: href,
      vod_name: tm ? unesc(tm[1]).trim() : '',
      vod_pic: pm ? absUrl(pm[1]) : '',
      vod_remarks: remark
    });
  }
  return list;
}

function pageCount(html, tid) {
  const nums = [];
  const re = new RegExp('/list-' + tid + '-(\\d+)/', 'g');
  let m;
  while ((m = re.exec(html))) nums.push(parseInt(m[1], 10));
  return nums.length ? Math.max.apply(null, nums) : 1;
}

function buildDetail(id, html) {
  const nameM = /<h2[^>]*class="[^"]*title[^"]*fs-3[^"]*"[^>]*>([\s\S]*?)<\/h2>/.exec(html);
  const name = nameM ? stripTags(nameM[1]) : '';

  // 详情区第一个 data-original 即海报
  const picM = /data-original="([^"]+)"/.exec(html);

  const typeM = /<p[^>]*class="[^"]*btn-danger[^"]*"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/.exec(html);
  const typeName = typeM ? stripTags(typeM[1]) : '';

  // 地区 / 语言：btn-info 内的 a 文本（美国 / 英语）
  let area = '';
  const infoM = /<p[^>]*class="[^"]*btn-info[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  if (infoM) {
    const items = [];
    const ar = /<a[^>]*>([^<]+)<\/a>/g;
    let am;
    while ((am = ar.exec(infoM[1]))) items.push(stripTags(am[1]));
    area = items.join(' / ');
  }

  const yearM = /<p[^>]*class="[^"]*btn-success[^"]*"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/.exec(html);
  const year = yearM ? stripTags(yearM[1]) : '';

  const actorM = /<span>主演：<\/span>\s*<span>([\s\S]*?)<\/span>/.exec(html);
  const actor = actorM ? stripTags(actorM[1]).replace(/\s*\/\s*/g, '/') : '';

  const directorM = /<span>导演：<\/span>\s*<span>([\s\S]*?)<\/span>/.exec(html);
  const director = directorM ? stripTags(directorM[1]).replace(/\s*\/\s*/g, '/') : '';

  // 简介：优先完整版 intro-all，回退「剧情介绍」区块
  let desc = '';
  const descM = /<div[^>]*class="[^"]*intro-all[^"]*"[^>]*>\s*<span>([\s\S]*?)<\/span>/.exec(html);
  if (descM) {
    desc = stripTags(descM[1]);
  } else {
    const secM = /<h2[^>]*class="title"[^>]*>剧情介绍<\/h2>[\s\S]{0,300}?<div[^>]*class="[^"]*section-content[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(html);
    if (secM) desc = stripTags(secM[1]);
  }

  // 播放列表：按 section 分组，每组一条线路
  const playFrom = [];
  const playUrl = [];
  const secRe = /<section[^>]*class="[^"]*vod-play-list-box[^"]*"[^>]*>([\s\S]*?)<\/section>/g;
  let sm;
  while ((sm = secRe.exec(html))) {
    const body = sm[1];
    const lineM = /<h2[^>]*class="title"[^>]*>([^<]+)<\/h2>/.exec(body);
    const lineName = lineM ? stripTags(lineM[1]) : '';
    const eps = [];
    const epRe = /<a[^>]*href="(\/play-[^"]+)"[^>]*title="[^"]*"[^>]*>([^<]*)<\/a>/g;
    let em;
    const seenEp = {};
    while ((em = epRe.exec(body))) {
      const u = em[1];
      if (seenEp[u]) continue;
      seenEp[u] = 1;
      eps.push(stripTags(em[2]) + '$' + u);
    }
    if (!eps.length) continue;
    playFrom.push(lineName);
    playUrl.push(eps.join('#'));
  }

  return {
    vod_id: id,
    vod_name: name,
    vod_pic: picM ? absUrl(picM[1]) : '',
    vod_year: year,
    vod_area: area,
    vod_type: typeName,
    vod_actor: actor,
    vod_director: director,
    vod_content: desc,
    vod_remarks: '',
    vod_play_from: playFrom.join('$$$'),
    vod_play_url: playUrl.join('$$$')
  };
}

function buildPlayer(html) {
  const m = /player_aaaa\s*=\s*(\{[\s\S]*?\})<\/script>/.exec(html);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1].replace(/\\\//g, '/'));
    if (!obj || !obj.url) return null;
    return { url: String(obj.url).replace(/\\\//g, '/'), parse: 0, header: { 'User-Agent': UA, 'Referer': HOST + '/' } };
  } catch (e) {
    const u = /"url":"([^"]+)"/.exec(m[1]);
    if (!u) return null;
    return { url: u[1].replace(/\\\//g, '/'), parse: 0, header: { 'User-Agent': UA, 'Referer': HOST + '/' } };
  }
}

function get(url) {
  const r = req(url, options());
  return (r && r.content) ? r.content : '';
}

const legacy = {
  init() {},
  home() { return JSON.stringify({ class: CLASSES, filters: {} }); },
  homeVod() { return JSON.stringify({ list: parseList(get(HOST + '/')).slice(0, 60) }); },
  category(tid, pg) {
    const page = Number(pg) || 1;
    const url = page <= 1 ? (HOST + '/list-' + tid + '/') : (HOST + '/list-' + tid + '-' + page + '/');
    const html = get(url);
    return JSON.stringify({ page: page, pagecount: pageCount(html, tid), limit: 30, total: 0, list: parseList(html) });
  },
  detail(id) {
    const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
    return JSON.stringify({ list: [buildDetail(id, get(url))] });
  },
  search(key) {
    // 站点搜索被滑块验证码拦截，暂不支持关键词搜索
    return JSON.stringify({ list: [] });
  },
  play(flag, id) {
    if (!id) return '';
    const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
    const player = buildPlayer(get(url));
    return player ? JSON.stringify(player) : '';
  }
};

let modern = null;
if (typeof Spider === 'function') {
  modern = class Haitu extends Spider {
    async fetch(url) {
      const r = await this.net.req(url, options());
      return r && r.content ? r.content : '';
    }
    homeContent() { return { class: CLASSES, filters: {} }; }
    async homeVideoContent() { return { list: parseList(await this.fetch(HOST + '/')).slice(0, 60) }; }
    async categoryContent(tid, pg) {
      const page = Number(pg) || 1;
      const url = page <= 1 ? (HOST + '/list-' + tid + '/') : (HOST + '/list-' + tid + '-' + page + '/');
      const html = await this.fetch(url);
      return { page: page, pagecount: pageCount(html, tid), limit: 30, total: 0, list: parseList(html) };
    }
    async detailContent(ids) {
      const id = Array.isArray(ids) ? ids[0] : ids;
      const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
      return { list: [buildDetail(id, await this.fetch(url))] };
    }
    async searchContent(key, quick, pg) {
      return { list: [] };
    }
    async playerContent(flag, id, vipFlags) {
      if (!id) return {};
      const url = id.startsWith('http') ? id : HOST + (id.startsWith('/') ? id : '/' + id);
      const player = buildPlayer(await this.fetch(url));
      return player || {};
    }
  };
}

export default modern || legacy;
