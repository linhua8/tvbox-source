// 最大资源（api.zuidapi.com）自定义 JS 蜘蛛
// 站点本身是苹果CMS，顶层「电影/电视剧/综艺/动漫」type_id 是空壳，
// 真正有数据的是下面的子分类。这里把子分类收成 7 个大类：
// 4K电影 / 电影 / 电视剧 / 综艺 / 动漫 / 纪录片 / 短剧
// 每个大类每页取 2 个子分类（各 20 条），翻页时轮换子分类，
// 既减少顶部标签数量，也避免一次请求太多页把电视拖慢。
import * as catvod from 'catvod';

const API = 'https://api.zuidapi.com/api.php/provide/vod/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const Spider = catvod && catvod.Spider ? catvod.Spider : null;

// 只收正常影视大类，伦理/三级/写真/两性/擦边短剧全部排除
const CLASSES = [
  { type_id: 'fourk', type_name: '4K电影' },
  { type_id: 'movie', type_name: '电影' },
  { type_id: 'tv', type_name: '电视剧' },
  { type_id: 'variety', type_name: '综艺' },
  { type_id: 'anime', type_name: '动漫' },
  { type_id: 'doc', type_name: '纪录片' },
  { type_id: 'short', type_name: '短剧' }
];

const GROUPS = {
  fourk: ['62'],
  movie: ['6', '7', '8', '9', '10', '11', '12', '70', '71'],
  tv: ['13', '14', '15', '16', '17', '18', '19', '23', '72'],
  variety: ['25', '26', '27', '28', '47'],
  anime: ['29', '30', '31', '39', '44', '45', '63', '75'],
  doc: ['20', '74'],
  short: ['54', '64', '65', '66', '67', '68', '69']
};

const ADULT = { 55: 1, 56: 1, 57: 1, 58: 1, 59: 1, 60: 1, 61: 1, 73: 1 };
const PAGE_SIZE = 40;

function options() {
  return {
    headers: {
      'User-Agent': UA,
      'Accept': 'application/json,text/plain,*/*'
    },
    timeout: 20000
  };
}

function apiUrl(params) {
  const keys = Object.keys(params);
  const q = [];
  for (let i = 0; i < keys.length; i++) {
    q.push(keys[i] + '=' + encodeURIComponent(params[keys[i]]));
  }
  return API + '?' + q.join('&');
}

function isAdult(v) {
  return !!ADULT[Number(v && v.type_id)];
}

function mapVod(v) {
  return {
    vod_id: String(v.vod_id == null ? '' : v.vod_id),
    vod_name: v.vod_name || '',
    vod_pic: v.vod_pic || '',
    vod_remarks: v.vod_remarks || v.vod_year || '',
    vod_year: v.vod_year || '',
    type_id: String(v.type_id == null ? '' : v.type_id)
  };
}

function mapDetail(v) {
  const out = mapVod(v);
  out.vod_content = v.vod_content || v.vod_blurb || '';
  out.vod_area = v.vod_area || '';
  out.vod_actor = v.vod_actor || '';
  out.vod_director = v.vod_director || '';
  out.vod_play_from = v.vod_play_from || '最大资源';
  out.vod_play_url = v.vod_play_url || '';
  return out;
}

function dedupe(list) {
  const seen = {};
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    const id = String(v.vod_id == null ? '' : v.vod_id);
    if (!id || seen[id]) continue;
    seen[id] = 1;
    out.push(v);
  }
  return out;
}

function pickGroup(ids, pg) {
  const groupSize = 2;
  const groupCount = Math.ceil(ids.length / groupSize);
  const page = Math.max(1, Number(pg) || 1);
  const round = Math.floor((page - 1) / groupCount) + 1;
  const idx = (page - 1) % groupCount;
  return {
    ids: ids.slice(idx * groupSize, idx * groupSize + groupSize),
    srcPage: round
  };
}

function pageResult(page, list) {
  return {
    page: page,
    pagecount: 999,
    limit: PAGE_SIZE,
    total: 0,
    list: list
  };
}

function getJson(url) {
  const r = req(url, options());
  if (!r || !r.content) return {};
  try {
    return JSON.parse(r.content);
  } catch (e) {
    return {};
  }
}

const legacy = {
  init() {},
  home() {
    return JSON.stringify({ class: CLASSES, filters: {} });
  },
  homeVod() {
    const j = getJson(apiUrl({ ac: 'detail', pg: 1 }));
    const list = (j.list || []).filter(function (v) { return !isAdult(v); }).map(mapVod);
    return JSON.stringify({ list: list });
  },
  category(tid, pg) {
    const ids = GROUPS[tid];
    const page = Math.max(1, Number(pg) || 1);
    if (!ids) return JSON.stringify(pageResult(page, []));
    const picked = pickGroup(ids, page);
    let raw = [];
    for (let i = 0; i < picked.ids.length; i++) {
      const j = getJson(apiUrl({ ac: 'detail', t: picked.ids[i], pg: picked.srcPage }));
      if (j.list && j.list.length) raw = raw.concat(j.list);
    }
    const list = dedupe(raw.filter(function (v) { return !isAdult(v); })).map(mapVod).slice(0, PAGE_SIZE);
    return JSON.stringify(pageResult(page, list));
  },
  detail(id) {
    const j = getJson(apiUrl({ ac: 'detail', ids: id }));
    const v = (j.list || [])[0];
    return JSON.stringify({ list: v ? [mapDetail(v)] : [] });
  },
  search() {
    return JSON.stringify({ list: [] });
  },
  play(flag, id) {
    const url = String(id || '').trim();
    if (!url) return '';
    return JSON.stringify({
      parse: /^https?:/i.test(url) ? 0 : 1,
      url: url,
      header: { 'User-Agent': UA }
    });
  }
};

let modern = null;
if (typeof Spider === 'function') {
  modern = class Zuida extends Spider {
    async fetchJson(url) {
      const r = await this.net.req(url, options());
      if (!r || !r.content) return {};
      try {
        return JSON.parse(r.content);
      } catch (e) {
        return {};
      }
    }
    homeContent() {
      return { class: CLASSES, filters: {} };
    }
    async homeVideoContent() {
      const j = await this.fetchJson(apiUrl({ ac: 'detail', pg: 1 }));
      const list = (j.list || []).filter(function (v) { return !isAdult(v); }).map(mapVod);
      return { list: list };
    }
    async categoryContent(tid, pg) {
      const ids = GROUPS[tid];
      const page = Math.max(1, Number(pg) || 1);
      if (!ids) return pageResult(page, []);
      const picked = pickGroup(ids, page);
      const pages = await Promise.all(picked.ids.map((id) => this.fetchJson(apiUrl({ ac: 'detail', t: id, pg: picked.srcPage }))));
      let raw = [];
      for (let i = 0; i < pages.length; i++) {
        if (pages[i].list && pages[i].list.length) raw = raw.concat(pages[i].list);
      }
      const list = dedupe(raw.filter(function (v) { return !isAdult(v); })).map(mapVod).slice(0, PAGE_SIZE);
      return pageResult(page, list);
    }
    async detailContent(ids) {
      const id = Array.isArray(ids) ? ids[0] : ids;
      const j = await this.fetchJson(apiUrl({ ac: 'detail', ids: id }));
      const v = (j.list || [])[0];
      return { list: v ? [mapDetail(v)] : [] };
    }
    async searchContent() {
      return { list: [] };
    }
    async playerContent(flag, id) {
      const url = String(id || '').trim();
      if (!url) return {};
      return {
        parse: /^https?:/i.test(url) ? 0 : 1,
        url: url,
        header: { 'User-Agent': UA }
      };
    }
  };
}

export default modern || legacy;
