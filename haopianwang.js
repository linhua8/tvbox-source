// haopianwang.com（好片严选）自定义 JS 蜘蛛
// 结构：分类 /vodshow/{tid}.html，翻页 /vodshow/{tid}/page/{n}.html
//      详情 /voddetail/{vid}.html（h1.hp-detail-title / hp-source-tab 线路 / hp-ep-group 选集）
//      播放 /vodplay/{vid}-{sid}-{nid}.html → iframe /Player/ec?episode={vid}-{sid}-{nid}
//           iframe 内 window.HP_PLAYER_CONFIG 含主源(url,带签名代理)与 backupUrls(含明文直链)
//      搜索 /vodsearch.html?wd={key}
import * as catvod from 'catvod';

const HOST = 'https://haopianwang.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const Spider = catvod.Spider;
const options = () => ({ headers: { 'User-Agent': UA, 'Referer': HOST + '/' }, timeout: 20000 });

const CLASSES = [
  { type_id: '1', type_name: '电影' },
  { type_id: '2', type_name: '剧集' },
  { type_id: '3', type_name: '综艺' },
  { type_id: '4', type_name: '动漫' },
  { type_id: '5', type_name: '短剧' },
  { type_id: '6', type_name: '纪录片' }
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

function abs(u) {
  if (!u) return '';
  u = unesc(String(u).trim());
  if (u.indexOf('//') === 0) return 'https:' + u;
  if (u.indexOf('http') === 0) return u;
  return HOST + (u.charAt(0) === '/' ? u : '/' + u);
}

function stripTags(s) {
  return unesc(String(s == null ? '' : s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// 列表：卡片 <a class="hp-card-poster" href="/voddetail/{id}.html" title="{名}">
//       内含 img(data-fallback 为原图)、hp-card-badge-left(如“正片/更新至12集”)
function parseList(html) {
  const list = [];
  const seen = {};
  const re = /<a([^>]*class="hp-card-poster"[^>]*)>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const body = m[2];
    const href = /href="([^"]+)"/.exec(attrs);
    if (!href) continue;
    const idm = /\/voddetail\/(\d+)\.html/.exec(href[1]);
    if (!idm) continue;
    const vid = '/voddetail/' + idm[1] + '.html';
    if (seen[vid]) continue;
    seen[vid] = 1;
    const t = /title="([^"]*)"/.exec(attrs);
    const pic = /data-fallback="([^"]*)"/.exec(body) || /src="([^"]*)"/.exec(body);
    const rem = /hp-card-badge-left">([^<]*)</.exec(body);
    list.push({
      vod_id: vid,
      vod_name: t ? unesc(t[1]).trim() : '',
      vod_pic: pic ? abs(pic[1]) : '',
      vod_remarks: rem ? unesc(rem[1]).trim() : ''
    });
  }
  return list;
}

function pageCount(html, tid) {
  const re = new RegExp('/vodshow/' + tid + '/page/(\\d+)\\.html', 'g');
  const nums = [];
  let m;
  while ((m = re.exec(html))) nums.push(parseInt(m[1], 10));
  return nums.length ? Math.max.apply(null, nums) : 1;
}

function buildDetail(id, html) {
  const name = (/<h1[^>]*class="hp-detail-title"[^>]*>([\s\S]*?)<\/h1>/.exec(html) || ['', ''])[1].replace(/<[^>]+>/g, '').trim();
  const og = /property="og:image" content="([^"]*)"/.exec(html);
  const pic = og ? og[1] : (/(?:data-fallback|src)="([^"]*)"[^>]*alt="[^"]*海报"/.exec(html) || ['', ''])[1];

  let desc = '';
  const ld = /"description":"((?:[^"\\]|\\.)*)"/.exec(html);
  if (ld) {
    try { desc = JSON.parse('"' + ld[1] + '"'); } catch (e) { desc = ld[1]; }
  }
  if (!desc) {
    const meta = /name="description" content="([^"]*)"/.exec(html);
    if (meta) desc = unesc(meta[1]);
  }
  if (desc) {
    const cut = desc.split(/剧情简介[：:]/);
    if (cut.length > 1) desc = cut[1].replace(/&hellip;$/, '').trim();
  }

  // 线路名（按出现顺序，与 sid 一致）
  const lineNames = [];
  const lnRe = /<span data-line-name>([^<]*)<\/span>/g;
  let lm;
  while ((lm = lnRe.exec(html))) lineNames.push(unesc(lm[1]).trim() || ('线路' + (lineNames.length + 1)));

  // 选集：按 sid 归组，保持出现顺序
  const groups = [];
  const idx = {};
  const epRe = /href="\/vodplay\/(\d+)-(\d+)-(\d+)\.html"[^>]*>\s*([^<]{0,16})\s*</g;
  let em;
  while ((em = epRe.exec(html))) {
    const sid = em[2];
    const path = '/vodplay/' + em[1] + '-' + sid + '-' + em[3] + '.html';
    const label = unesc(em[4]).trim() || ('第' + em[3] + '集');
    if (idx[sid] === undefined) {
      idx[sid] = groups.length;
      groups.push({ sid: sid, eps: [] });
    }
    const g = groups[idx[sid]];
    if (!g.eps.some((x) => x.split('$')[1] === path)) g.eps.push(label + '$' + path);
  }

  const playFrom = [];
  const playUrl = [];
  groups.forEach(function (g, i) {
    if (!g.eps.length) return;
    playFrom.push(lineNames[i] || ('线路' + (i + 1)));
    playUrl.push(g.eps.join('#'));
  });

  let remark = '';
  const tagRe = /<span class="hp-detail-tag">([^<]+)<\/span>/g;
  let tm;
  while ((tm = tagRe.exec(html))) remark = tm[1];

  return {
    vod_id: id,
    vod_name: name,
    vod_pic: pic ? abs(pic) : '',
    vod_remarks: unesc(remark || '').trim(),
    vod_content: stripTags(desc).slice(0, 600),
    vod_play_from: playFrom.join('$$$'),
    vod_play_url: playUrl.join('$$$')
  };
}

// iframe 取流：优先 backupUrls 里的明文 m3u8 直链，其次 /api_hp.php 签名代理
function buildPlayer(html) {
  const m = /window\.HP_PLAYER_CONFIG\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/.exec(html);
  if (!m) return null;
  const raw = m[1].replace(/\\u0026/g, '&');
  let cfg = null;
  try { cfg = JSON.parse(raw); } catch (e) { cfg = null; }
  const header = { 'User-Agent': UA, 'Referer': HOST + '/' };
  if (cfg) {
    const backs = Array.isArray(cfg.backupUrls) ? cfg.backupUrls : [];
    for (let i = 0; i < backs.length; i++) {
      if (/^https?:\/\/[^\s]+\.m3u8/.test(backs[i])) {
        return { url: backs[i], parse: 0, header: header };
      }
    }
    if (cfg.url) {
      return { url: abs(cfg.url), parse: 0, header: header };
    }
  }
  const direct = /"(https?:\/\/[^"]+\.m3u8[^"]*)"/.exec(raw);
  if (direct) return { url: detail_unslash(direct[1]), parse: 0, header: header };
  const prox = /"url":"(\/api_hp\.php[^"]*)"/.exec(raw);
  if (prox) return { url: HOST + prox[1].replace(/\\\//g, '/'), parse: 0, header: header };
  return null;
}

function detail_unslash(s) {
  return String(s).replace(/\\\//g, '/');
}

function get(url) {
  const r = req(url, options());
  return (r && r.content) ? r.content : '';
}

const legacy = {
  init() {},
  home() { return JSON.stringify({ class: CLASSES, filters: {} }); },
  homeVod() { return JSON.stringify({ list: parseList(get(HOST + '/')) }); },
  category(tid, pg) {
    const page = Number(pg) || 1;
    const url = page <= 1 ? (HOST + '/vodshow/' + tid + '.html')
                          : (HOST + '/vodshow/' + tid + '/page/' + page + '.html');
    const html = get(url);
    return JSON.stringify({ page: page, pagecount: pageCount(html, tid), limit: 40, total: 0, list: parseList(html) });
  },
  detail(id) {
    const url = id.indexOf('http') === 0 ? id : (HOST + id);
    return JSON.stringify({ list: [buildDetail(id, get(url))] });
  },
  search(key) {
    const url = HOST + '/vodsearch.html?wd=' + encodeURIComponent(key || '');
    return JSON.stringify({ list: parseList(get(url)) });
  },
  play(flag, id) {
    let url;
    if (id.indexOf('http') === 0) {
      const m = /\/vodplay\/(\d+)-(\d+)-(\d+)\.html/.exec(id);
      url = m ? (HOST + '/Player/ec?episode=' + m[1] + '-' + m[2] + '-' + m[3]) : id;
    } else {
      const m = /\/vodplay\/(\d+)-(\d+)-(\d+)\.html/.exec(id);
      url = m ? (HOST + '/Player/ec?episode=' + m[1] + '-' + m[2] + '-' + m[3]) : (HOST + id);
    }
    const p = buildPlayer(get(url));
    return p ? JSON.stringify(p) : '';
  }
};

let modern = null;
if (typeof Spider === 'function') {
  modern = class HaoPian extends Spider {
    async fetch(url) {
      const r = await this.net.req(url, options());
      return r && r.content ? r.content : '';
    }
    homeContent() { return { class: CLASSES, filters: {} }; }
    async homeVideoContent() { return { list: parseList(await this.fetch(HOST + '/')) }; }
    async categoryContent(tid, pg) {
      const page = Number(pg) || 1;
      const url = page <= 1 ? (HOST + '/vodshow/' + tid + '.html')
                            : (HOST + '/vodshow/' + tid + '/page/' + page + '.html');
      const html = await this.fetch(url);
      return { page: page, pagecount: pageCount(html, tid), limit: 40, total: 0, list: parseList(html) };
    }
    async detailContent(ids) {
      const id = Array.isArray(ids) ? ids[0] : ids;
      const url = id.indexOf('http') === 0 ? id : (HOST + id);
      return { list: [buildDetail(id, await this.fetch(url))] };
    }
    async searchContent(key) {
      const url = HOST + '/vodsearch.html?wd=' + encodeURIComponent(key || '');
      return { list: parseList(await this.fetch(url)) };
    }
    async playerContent(flag, id) {
      let url = id;
      const m = /\/vodplay\/(\d+)-(\d+)-(\d+)\.html/.exec(id);
      if (m) url = HOST + '/Player/ec?episode=' + m[1] + '-' + m[2] + '-' + m[3];
      else if (id.indexOf('http') !== 0) url = HOST + id;
      const p = buildPlayer(await this.fetch(url));
      return p || {};
    }
  };
}

export default modern || legacy;
