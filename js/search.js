/* =========================================================
   貯存系統法規客服｜知識庫搜尋模組（不使用生成式 AI）
   - 只在「知識庫資料」內搜尋：法規條文、官方常見問題、法規主題說明
   - 中文文字正規化、同義詞、國字數字轉換、雙字詞加權（BM25）
   - 回傳三種結果：answer（找到明確答案）/ related（相關參考資料）/ none（找不到足夠依據）
   ========================================================= */
(function(root){
  "use strict";

  const DEFAULT_CFG = {
    FIELD_W: { title: 2.0, kw: 1.6, body: 1.0 },   // 題目 > 關鍵字 > 內文
    TYPE_W:  { faq: 1.0, topic: 1.05, law: 1.0, manual: 0.9, history: 0.8 }, // 來源權威
    ANSWER_COVER: 0.62,      // 問題重要詞被涵蓋比例達此值，才視為「明確答案」
    ANSWER_TITLE_COVER: 0.45,// 且題目／關鍵字涵蓋比例達此值
    RELATED_COVER: 0.34,     // 達此值列為「相關參考資料」
    UNSEEN_W: 0.35,          // 知識庫完全沒有的詞，在涵蓋率分母中的權重
    MARGIN: 0.85,            // 第二名分數未達第一名 85% 才算明顯領先
    MAX_RELATED: 3
  };

  /* ---------- 國字數字 → 阿拉伯數字（只用於搜尋比對，不改變顯示原文） ---------- */
  const CN_D = { "零":0,"〇":0,"○":0,"一":1,"二":2,"兩":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9 };
  const CN_U = { "十":10,"百":100,"千":1000 };
  function cnToInt(s){
    if(s.includes("萬")){ const [a,b] = s.split("萬"); return (a ? cnToInt(a) : 1) * 10000 + (b ? cnToInt(b) : 0); }
    let total = 0, num = 0, lastUnit = 10000;
    for(const ch of s){
      if(ch in CN_D){ num = CN_D[ch]; }
      else if(ch in CN_U){ total += (num || 1) * CN_U[ch]; lastUnit = CN_U[ch]; num = 0; }
    }
    // 「一百十」＝110：單位後省略的零
    return total + num;
  }
  const UNIT = "年|月|日|條|項|款|目|口|次|座|段|公升|公尺|公秉|公分|公斤|小時|個月|公頃|毫米|倍|支|筆|天";
  const CN_NUM_RE = new RegExp(`([零〇○一二兩三四五六七八九十百千萬]+)(?=${UNIT})`, "g");
  function convertNumbers(t){
    t = t.replace(/百分之([零〇○一二三四五六七八九十百千]+)/g, (m, n)=> cnToInt(n) + "%");
    return t.replace(CN_NUM_RE, (m, n)=>{
      if(n.length === 1 && !(n in CN_D) ) return m;          // 單獨「十」「百」不轉
      return String(cnToInt(n));
    });
  }

  function esc(s){ return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  /* ---------- 建立搜尋器 ---------- */
  function create(data, cfg){
    cfg = Object.assign({}, DEFAULT_CFG, cfg || {});
    const syn = data.synonyms || { equivalent: [], related: [], stop: [] };

    // 同義詞：長詞優先，一次替換，避免重複替換
    const eqMap = new Map();
    (syn.equivalent || []).forEach(g=>{
      eqMap.set(base(g.canonical), base(g.canonical));
      (g.variants || []).forEach(v=> { if(!eqMap.has(base(v))) eqMap.set(base(v), base(g.canonical)); });
    });
    const eqKeys = [...eqMap.keys()].sort((a,b)=> b.length - a.length);
    const eqRe = eqKeys.length ? new RegExp(eqKeys.map(esc).join("|"), "g") : null;
    const stops = (syn.stop || []).map(base).sort((a,b)=> b.length - a.length);
    const stopRe = stops.length ? new RegExp(stops.map(esc).join("|"), "g") : null;
    const oos = ((syn.out_of_scope && syn.out_of_scope.terms) || []).map(base).filter(Boolean);
    const relGroups = (syn.related || []).map(g=>({
      group: g.group, note: g.note, ambiguous: !!g.ambiguous,
      terms: (g.terms || []).map(x=> canon(x)), trigger: (g.trigger || []).map(x=> canon(x))
    }));

    // 基本正規化：全形半形、大小寫、去除標點空白、國字數字
    function base(t){
      return convertNumbers(String(t || "").normalize("NFKC").toUpperCase())
        .replace(/[臺]/g, "台").replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
    }
    function canon(t){ const b = base(t); return eqRe ? b.replace(eqRe, m=> eqMap.get(m)) : b; }
    function grams(t){
      const out = [];
      t.split(/\s+/).forEach(seg=>{
        if(!seg) return;
        if(seg.length === 1){ return; }
        for(let i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2));
        // 英數字詞整體（如 MTBE、116）
        (seg.match(/[A-Z0-9%]{2,}/g) || []).forEach(w=> out.push("#" + w));
      });
      return out;
    }

    /* ----- 建立文件索引 ----- */
    const docs = [];
    (data.faq || []).forEach(f=>{
      if(f.status && f.status !== "有效") return;
      docs.push({ type: "faq", id: f.id, ref: f, label: f.q,
        title: f.q, kw: (f.keywords || []).concat(f.category ? [f.category] : []).join(" "), body: f.a });
    });
    (data.regulations || []).forEach(r=>{
      if(r.status && r.status !== "現行有效") return;
      const name = r.short === "指定物質公告" ? r.law : `${r.short}第${r.article}條`;
      docs.push({ type: "law", id: r.id, ref: r, label: lawLabel(r),
        title: `${r.law} ${name} ${r.chapter || ""}`, kw: (r.keywords || []).join(" "), body: r.paragraphs.join(" ") });
    });
    (data.topics || []).forEach(t=>{
      docs.push({ type: "topic", id: t.id, ref: t, label: t.label,
        title: t.label, kw: (t.keywords || []).join(" "), body: t.public || "" });
    });

    // 詞典：同義詞標準用詞、相關詞、各資料的關鍵字；用來切開查詢句，避免跨詞的雜訊字組
    const dict = new Set();
    (syn.equivalent || []).forEach(g=> dict.add(canon(g.canonical)));
    relGroups.forEach(g=> g.terms.concat(g.trigger).forEach(x=> dict.add(x)));
    docs.forEach(d=> String(d.kw).split(/\s+/).forEach(k=> dict.add(canon(k))));
    stops.forEach(w=> dict.delete(w));
    const dictWords = [...dict].filter(w=> w && w.length >= 2 && !/\s/.test(w)).sort((a,b)=> b.length - a.length);
    const dictRe = dictWords.length ? new RegExp(dictWords.map(esc).join("|"), "g") : null;

    const N = docs.length, df = new Map(), avg = { title: 0, kw: 0, body: 0 };
    docs.forEach(d=>{
      d.f = {};
      ["title","kw","body"].forEach(k=>{
        const g = grams(canon(d[k])); const tf = new Map();
        g.forEach(x=> tf.set(x, (tf.get(x) || 0) + 1));
        d.f[k] = { tf, len: g.length }; avg[k] += g.length;
      });
      const all = new Set([...d.f.title.tf.keys(), ...d.f.kw.tf.keys(), ...d.f.body.tf.keys()]);
      all.forEach(x=> df.set(x, (df.get(x) || 0) + 1));
      d.normTitle = canon(d.type === "faq" ? d.ref.q : d.label).replace(/\s/g, "");
    });
    Object.keys(avg).forEach(k=> avg[k] = avg[k] / Math.max(1, N) || 1);
    const idf = x => { const n = df.get(x) || 0; return Math.log(1 + (N - n + 0.5) / (n + 0.5)); };
    const maxIdf = Math.log(1 + (N + 0.5) / 0.5);

    function lawLabel(r){
      if(r.short === "指定物質公告") return `${r.law}（${r.amended}）`;
      const first = (r.paragraphs[0] || "").replace(/\s/g, "");
      return `${r.short}第${r.article}條：${first.length > 26 ? first.slice(0, 26) + "…" : first}`;
    }

    /* ----- 查詢 ----- */
    function prepare(q){
      let t = canon(q);
      const raw = t;
      if(dictRe) t = t.replace(dictRe, m=> " " + m + " ");
      if(stopRe) t = t.split(/\s+/).map(seg=> dict.has(seg) ? seg : seg.replace(stopRe, " ")).join(" ");
      // 相關詞（法規意義不同）只擴充搜尋，權重較低
      const extra = [], hitGroups = [];
      relGroups.forEach(g=>{
        let rest = raw; g.terms.forEach(x=> rest = rest.split(x).join(" "));
        const trig = g.trigger.some(x=> x && rest.includes(x));
        const term = g.terms.some(x=> x && raw.includes(x));
        if(trig || term){
          hitGroups.push({ g, trig, term });
          g.terms.forEach(x=> extra.push(x));
        }
      });
      return { text: t, raw, extra, hitGroups };
    }

    function scoreDoc(d, qg, wmap){
      let s = 0, cov = 0, tcov = 0;
      const W = cfg.FIELD_W, k1 = 1.2, b = 0.75;
      qg.forEach(x=>{
        const w = wmap.get(x) || 1; const id = idf(x);
        let hit = false, thit = false, part = 0;
        ["title","kw","body"].forEach(k=>{
          const f = d.f[k]; const tf = f.tf.get(x) || 0;
          if(!tf) return;
          hit = true; if(k !== "body") thit = true;
          part += W[k] * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * f.len / avg[k]));
        });
        s += w * id * part;
        if(hit && w >= 1) cov += id;
        if(thit && w >= 1) tcov += id;
      });
      return { s: s * (cfg.TYPE_W[d.type] || 1), cov, tcov };
    }

    // 意圖詞：問題含左邊任一詞，第一名資料（題目、關鍵字；法條含內文）也要含同組任一詞
    const INTENTS = [["監測","檢測"],["多久","頻率","幾年","幾個月","一次"],["罰","處分"]];

    // 一段文字的重要詞被某筆資料涵蓋的比例（用於多部分問題檢查）
    function coverOf(d, text){
      const pp = prepare(text);
      const all = [...new Set(grams(pp.text))];
      const qg = all.filter(x=> df.has(x));
      if(!qg.length) return all.length ? 0 : null;   // 全是知識庫沒有的詞：視為沒答到
      if(qg.length < 2) return null;                 // 太短，不判斷
      const wmap = new Map(qg.map(x=> [x, 1]));
      let denom = 0; qg.forEach(x=> denom += idf(x));
      return scoreDoc(d, qg, wmap).cov / (denom || 1);
    }
    // 多部分問題：用「還有、另外、以及、順便、此外」或標點分成幾段，
    // 若有一段完全沒被答案涵蓋，回傳那一段文字，讓畫面註明「只回答了一部分」
    function splitParts(question){
      return String(question || "").split(/還有|另外|以及|順便|此外|[，,；;？?。！!\n]/)
        .map(x=> x.trim()).filter(x=> x.replace(/\s/g, "").length >= 3);
    }
    function partialPart(question, d){
      const parts = splitParts(question);
      if(parts.length < 2) return null;
      for(const part of parts){
        const c = coverOf(d, part);
        if(c !== null && c < cfg.RELATED_COVER) return part;
      }
      return null;
    }

    // 116 年 1 月 1 日起的規定分散在三條（地下儲槽、地上儲槽、改善期限），問整體規定時一次列出。
    // 只在整句都是下列用語時才觸發；指明地上／地下、改善、罰則、申報期限等問法，仍照原本的搜尋。
    const Y116_IDS = ["MGMT-17","MGMT-27","MGMT-32"];
    const Y116_YEAR = /(中華民國|民國)?116(年度|年)?(1月1日)?|(西元)?2027(年度|年)(1月1日)?/;
    const Y116_OTHER = /(除了?)?汽油?(、|和|及|與|跟|或)?柴油(以外|之外)的?(其他|其它)?(指定)?物質|(其他|其它)指定物質/;
    const Y116_START = /列管|納管|管制|新規|新增|新的?規定|開始|起|適用|實施|上路|生效|規定/;
    const Y116_WHEN = /什麼時候|何時|哪一?年|幾年|時程/;
    const Y116_WORDS = /列管|納管|管制|指定物質|物質|規定|規範|法規|新增|適用|實施|上路|生效|開始|時程|監測|記錄|紀錄|申報|貯存系統|儲槽系統|儲槽|事業|業者|什麼時候|何時|哪一?年|幾年|哪些|哪個|什麼|需要|以後|之後|請問|[起後新的是有要會被需應做嗎呢啊及和與、才就在從自]/g;
    function year116Docs(question){
      const t = base(question).replace(/\s/g, "");
      const year = Y116_YEAR.test(t), other = Y116_OTHER.test(t);
      if(!Y116_START.test(t) || !(year || (other && Y116_WHEN.test(t)))) return null;
      if(t.replace(Y116_YEAR, "").replace(Y116_OTHER, "").replace(Y116_WORDS, "")) return null;
      const list = Y116_IDS.map(id=> docs.find(d=> d.id === id));
      return list.every(Boolean) ? list : null;
    }

    // 固定問法：整句都是下列用語時才觸發，其他問法仍照原本的搜尋
    //  - 問「多久申報一次」：答申報期限（不是監測頻率）
    //  - 問「地上儲槽要做哪些監測」：答管理辦法第20條；問監測頻率時列出第20、22～24條供點選
    const byId = id=> docs.find(d=> d.id === id);
    const ABOVE_IDS = ["MGMT-20","MGMT-22","MGMT-23","MGMT-24"];
    const FREQ = /頻率|多久|幾個月|每年幾次|1年幾次/;
    const REPORT_WORDS = /地上儲槽|地下儲槽|儲槽|貯存系統|系統|加油站|事業|業者|監測紀錄|監測記錄|紀錄|記錄|網路申報|線上申報|申報|頻率|多久|幾個月|每年幾次|1年幾次|1次|一次|需要|必須|請問|[的是有要會需應做得和與及、才就呢啊嗎]/g;
    const ABOVE_WORDS = /地上儲槽|系統|監測|方式|方法|種類|項目|規定|頻率|多久|幾個月|1次|一次|哪些|哪幾種|什麼|需要|必須|應該|如何|怎麼|請問|[的是有要會需應做測呢啊]/g;
    function aboveOnly(t){ return t.includes("地上儲槽") && !t.includes("地下"); }
    function fixedAnswer(t){
      if(t.includes("申報") && FREQ.test(t) && !t.replace(REPORT_WORDS, "")){
        const top = byId("report_deadline");
        const ids = aboveOnly(t) ? ["MGMT-25"] : t.includes("地下儲槽") && !t.includes("地上") ? ["MGMT-16"] : ["MGMT-16","MGMT-25"];
        return top ? { mode: "answer", top, related: ids.concat("FAQ-044").map(byId).filter(Boolean) } : null;
      }
      if(aboveOnly(t) && t.includes("監測") && !t.replace(ABOVE_WORDS, "")){
        const list = ABOVE_IDS.map(byId);
        if(!list.every(Boolean)) return null;
        if(FREQ.test(t)) return { mode: "related", top: null, related: list };
        if(/哪些|哪幾種|什麼|方式|方法|種類|項目|如何|怎麼/.test(t)) return { mode: "answer", top: list[0], related: list.slice(1).concat(byId("MGMT-21") || []) };
      }
      return null;
    }

    function search(question){
      const p = prepare(question);
      const out = { mode: "none", top: null, related: [], note: null, query: p };
      const compact = p.raw.replace(/\s/g, "");
      if(!compact) return out;
      // 不回答範圍（補助、費用、推薦廠商等）：直接查無依據
      if(oos.some(x=> compact.includes(x))){ out.outOfScope = true; return out; }

      // 1) 直接指定條號：例如「管理辦法第11條」「水污法第33條」
      const m = compact.match(/^(管理辦法|辦法|水污法|水污染防治法)?第(\d+)條/);
      if(m){
        const law = /水污/.test(m[1] || "") ? "WPCA" : "MGMT";
        const d = docs.find(x=> x.type === "law" && x.id === `${law}-${m[2]}`);
        if(d && compact.length - m[0].length <= 8){
          out.mode = "answer"; out.top = d; out.exact = true;
          // 例如「第11條還有第12條」：只回答第一條，另一條註明沒答到
          const rest = compact.slice(m[0].length);
          if(/第\d+條/.test(rest)) out.partial = rest.replace(/^(還有|另外|以及|和|跟|及)/, "");
          return out;
        }
      }
      // 2) 與常見問題題目完全相同（例如點選題目）
      const ex = docs.find(d=> d.normTitle && d.normTitle === compact);
      if(ex){ out.mode = "answer"; out.top = ex; out.exact = true; }

      // 2-1) 116 年起的整體規定：三條一次列出
      const y116 = out.top ? null : year116Docs(question);
      if(y116){
        out.mode = "answer"; out.top = y116[0]; out.combined = y116;
        out.related = docs.filter(d=> d.id === "designated_substances");
        return out;
      }

      // 2-2) 固定問法：多久申報一次、地上儲槽監測方式
      const fixed = out.top ? null : fixedAnswer(compact);
      if(fixed) return Object.assign(out, fixed);

      // 3) 加權搜尋
      const wmap = new Map();
      const qg = [...new Set(grams(p.text))];
      qg.forEach(x=> wmap.set(x, 1));
      p.extra.forEach(t=> grams(t).forEach(x=>{ if(!wmap.has(x)){ wmap.set(x, 0.35); qg.push(x); } }));
      if(!qg.length && !out.top) return out;

      // 涵蓋率分母：只算使用者原本的詞
      let denom = 0;
      qg.forEach(x=>{ const w = wmap.get(x); if(w < 1) return; denom += df.has(x) ? idf(x) : cfg.UNSEEN_W * maxIdf; });
      denom = denom || 1;

      const ranked = docs.map(d=>{
        const r = scoreDoc(d, qg, wmap);
        const cover = Math.min(1, r.cov / denom);
        // 排序分數：相關度 × 涵蓋率（避免只靠「相關詞」擴充而排到前面）
        return { d, s: r.s * (0.25 + 0.75 * cover), cover, tcover: Math.min(1, r.tcov / denom) };
      }).filter(r=> r.s > 0).sort((a,b)=> b.s - a.s);
      out.ranked = ranked;

      if(out.top){
        out.related = ranked.filter(r=> r.d !== out.top && r.cover >= cfg.RELATED_COVER).slice(0, cfg.MAX_RELATED).map(r=> r.d);
        return out;
      }
      const best = ranked[0];
      if(!best) return out;

      const amb = p.hitGroups.find(h=> h.g.ambiguous && h.trig && !h.term);
      if(amb){
        out.mode = "related"; out.note = amb.g.note;
        // 只列出含有該組法規用詞的資料，依相關度排序
        const has = r=> amb.g.terms.some(x=> (r.d.f.title.tf.size && canon(r.d.title + " " + r.d.kw + " " + r.d.body).includes(x)));
        out.related = ranked.filter(has).slice(0, cfg.MAX_RELATED).map(r=> r.d);
        if(!out.related.length) out.mode = "none";
        return out;
      }
      const second = ranked[1];
      const clear = !second || second.s < best.s * cfg.MARGIN;   // 第一名需明顯領先
      // 意圖檢查：問題在問「監測」「多久／頻率」「罰」，第一名資料卻完全沒提到這類字，就不直接回答（改列相關資料）
      const hay = canon(best.d.title + " " + best.d.kw + (best.d.type === "law" ? " " + best.d.body : ""));
      const intentMiss = INTENTS.some(g=> g.some(w=> p.raw.includes(w)) && !g.some(w=> hay.includes(w)));
      out.intentMiss = intentMiss;
      if(clear && !intentMiss && best.cover >= cfg.ANSWER_COVER && (best.tcover >= cfg.ANSWER_TITLE_COVER || best.cover >= 0.9)){
        out.mode = "answer"; out.top = best.d; out.score = best;
        out.related = ranked.slice(1).filter(r=> r.cover >= cfg.RELATED_COVER).slice(0, cfg.MAX_RELATED).map(r=> r.d);
        out.partial = partialPart(question, best.d);
        // 只問地上儲槽時，不直接回答「地下儲槽監測」主題，改列地上儲槽相關條文
        if(best.d.id === "ust_monitoring" && aboveOnly(compact)){
          out.mode = "related"; out.top = null; out.partial = null;
          out.related = ABOVE_IDS.map(byId).filter(Boolean);
        }
      }else if(best.cover >= cfg.RELATED_COVER){
        out.mode = "related"; out.score = best;
        out.multiPart = splitParts(question).length >= 2 && /還有|另外|以及|順便|此外/.test(question);
        out.related = ranked.filter(r=> r.cover >= cfg.RELATED_COVER).slice(0, cfg.MAX_RELATED).map(r=> r.d);
      }
      return out;
    }

    return { search, docs, canon, size: N };
  }

  /* ---------- 讀取知識庫 JSON（GitHub Pages 上同一網站內） ---------- */
  async function load(basePath){
    basePath = basePath || "data/";
    const get = async f => { const r = await fetch(basePath + f, { cache: "no-cache" }); if(!r.ok) throw new Error(f + " " + r.status); return r.json(); };
    const [manifest, faq, regulations, synonyms] = await Promise.all(
      ["knowledge_manifest.json","faq.json","regulations.json","synonyms.json"].map(get));
    return { manifest, faq, regulations, synonyms };
  }

  const api = { create, load, convertNumbers, DEFAULT_CFG };
  if(typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KBSearch = api;
})(typeof window !== "undefined" ? window : this);
