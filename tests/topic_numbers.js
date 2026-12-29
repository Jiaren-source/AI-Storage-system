// 主題說明數字核對：node tests/topic_numbers.js
// 檢查 index.html 中 const KB 每則主題說明（民眾版、機關版）出現的數字，
// 是否都能在該主題附掛的法規原文（TOPIC_LAWS）或引用的常見問題原文中找到。
// 找不到的數字會列出來；全部找得到才算通過（結束代碼 0）。
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const K = require(path.join(ROOT, "js", "search.js"));
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const URL = { MGMT: "", RULES: "", FAQ: "", WPCA: "", SUBST: "" };
const kbSrc = html.slice(html.indexOf("const KB = [") + 11, html.indexOf("const FAQ = [")).trim().replace(/;\s*\/\*[\s\S]*$/, "").replace(/;\s*$/, "");
const KB = eval(kbSrc);
const tlSrc = html.slice(html.indexOf("const TOPIC_LAWS = {") + 19, html.indexOf("};", html.indexOf("const TOPIC_LAWS = {")) + 1);
const TOPIC_LAWS = eval("(" + tlSrc + ")");
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "regulations.json"), "utf8"));
const FAQ = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "faq.json"), "utf8"));

const D = { "○":"0","〇":"0","零":"0","一":"1","二":"2","三":"3","四":"4","五":"5","六":"6","七":"7","八":"8","九":"9" };
function cnInt(s){ // 只處理到「萬」以下，用於清單序號
  let total = 0, num = 0;
  for(const ch of s){ if(ch in D) num = +D[ch]; else if(ch === "十"){ total += (num || 1) * 10; num = 0; } else if(ch === "百"){ total += (num || 1) * 100; num = 0; } }
  return total + num;
}
function norm(t){
  t = String(t).normalize("NFKC");
  t = t.replace(/([○〇零一二三四五六七八九]+)[.．]([○〇零一二三四五六七八九]+)/g, (m, a, b) => [...a].map(c => D[c]).join("") + "." + [...b].map(c => D[c]).join(""));
  t = t.replace(/百萬分之([零〇○一二三四五六七八九十百千]+)/g, (m, n) => String(cnInt(n)));
  t = K.convertNumbers(t);
  t = t.replace(/(^|[^一二三四五六七八九十])([一二三四五六七八九十]+)、/g, (m, p, n) => p + cnInt(n) + "、"); // 清單序號（例：三十四、）
  t = t.replace(/(\d),(?=\d)/g, "$1");
  return t;
}
function numbersIn(t){
  t = norm(t)
    .replace(/第\s*\d+(\s*[～~至-]\s*(第\s*)?\d+)?\s*(條|項|款|目)?/g, " ")   // 條號、項次
    .replace(/\d+\s*(條|項|款|目)(?![數])/g, m => /項$/.test(m) ? m : " ")  // 「第」省略的條號
    .replace(/[A-Za-z]+[\d.]+[A-Za-z]*/g, " ")                              // NIEA M201.12C 等代碼
    .replace(/^\s*\d+\.\s/gm, " ");                                          // 編號清單
  return [...new Set((t.match(/\d+(\.\d+)?/g) || []))];
}

let fail = 0;
for(const tp of KB){
  // 依據 = 附掛條文（TOPIC_LAWS）＋ sources 列出的條文（例：「管理辦法 第4條、第5條」）
  const ids = new Set(TOPIC_LAWS[tp.id] || []);
  (tp.sources || []).forEach(s => {
    const law = /^管理辦法/.test(s.t) ? "MGMT" : /^水污染防治法\s*第/.test(s.t) ? "WPCA" : null;
    if(law) (s.t.match(/第(\d+)條/g) || []).forEach(m => ids.add(law + "-" + m.replace(/\D/g, "")));
  });
  const laws = [...ids].map(id => REG.find(r => r.id === id)).filter(Boolean);
  const faqs = FAQ.filter(f => (tp.sources || []).some(s => s.t.replace(/^常見問題：/, "") === f.q));
  const corpus = norm(laws.map(r => r.paragraphs.join(" ") + " " + r.amended).join(" ") + " " + faqs.map(f => f.q + " " + f.a).join(" "));
  const have = new Set(corpus.match(/\d+(\.\d+)?/g) || []);
  for(const tone of ["public", "agency"]){
    const miss = numbersIn(tp[tone] || "").filter(n => !have.has(n));
    if(miss.length){ fail++; console.log(`✗ ${tp.id}（${tone}）找不到依據的數字：${miss.join("、")}`); }
    else console.log(`✓ ${tp.id}（${tone}）`);
  }
}
if(fail){ console.log(`\n有 ${fail} 則主題說明含有找不到依據的數字，請補附掛條文、引用的常見問題，或刪除該數字。`); process.exit(1); }
console.log("\n全部主題說明的數字都找得到依據。");
