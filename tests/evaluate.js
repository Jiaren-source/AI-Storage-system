// 測試方式：node tests/evaluate.js tests/test_questions.csv -v [輸出結果.csv]
// 比較「舊版搜尋（index.html）」與「新版搜尋（js/search.js + data/）」
// 2026-12-11：index.html 已移除舊版搜尋（不再當備援），舊版欄位改顯示「已移除」
const fs=require('fs');
function parseCSV(t){const rows=[];for(const line of t.split(/\r?\n/)){if(!line.trim())continue;const c=[];let cur='',q=false;for(const ch of line){if(ch=='"'){q=!q;continue}if(ch==','&&!q){c.push(cur);cur='';continue}cur+=ch}c.push(cur);rows.push(c)}return rows}
const rows=parseCSV(fs.readFileSync(process.argv[2],'utf8')).slice(1).map(r=>({no:r[0],type:r[1],q:r[2],exp:r[3],acc:(r[4]||'').split('|').filter(Boolean)}));
// ---- old engine ----
const h=fs.readFileSync(require('path').join(__dirname,'..','index.html'),'utf8');
const s=h.indexOf('const URL = {'),e=h.indexOf('async function mockAnswer');
let code=h.slice(s,e).replace(/function buildSystemPrompt[\s\S]*?\n  }\n/,'');
let old=null;try{old=new Function('CONFIG',code+';return {kbRetrieve,faqRank,FAQ};')({RULES_URL:'',FAQ_URL:''});}catch(e){old=null;}
const faqId=q=>'FAQ-'+String(old.FAQ.findIndex(f=>f.q===q)+1).padStart(3,'0');
function oldSearch(q){if(!old)return{mode:'removed',top:null,rel:[]};const kb=old.kbRetrieve(q),ranked=old.faqRank(q),top=ranked[0];
 if(top&&top.score>=0.75&&!(kb&&kb.score>=3))return{mode:'answer',top:faqId(top.f.q),rel:ranked.slice(1,4).filter(r=>r.score>=0.4).map(r=>faqId(r.f.q))};
 if(kb)return{mode:'answer',top:kb.item.id,rel:ranked.slice(0,3).filter(r=>r.score>=0.35).map(r=>faqId(r.f.q))};
 if(top&&top.score>=0.45)return{mode:'answer',top:faqId(top.f.q),rel:ranked.slice(1,4).filter(r=>r.score>=0.35).map(r=>faqId(r.f.q))};
 return{mode:'none',top:null,rel:ranked.slice(0,3).filter(r=>r.score>=0.25).map(r=>faqId(r.f.q))};}
const S=require('./harness.js')();
function newSearch(q){const r=S.search(q);return{mode:r.mode,top:r.top?r.top.id:null,rel:r.related.map(d=>d.id)}}
function judge(row,r){
 if(r.mode==='removed') return '已移除';
 const inAcc=x=>row.acc.includes(x);
 if(row.exp==='none'){ if(r.mode==='answer') return '錯誤回答'; return '正確'; }
 if(r.mode==='answer') return inAcc(r.top)?'正確':'錯誤回答';
 if(r.mode==='related') return r.rel.some(inAcc)?(row.exp==='related'?'正確':'列出相關'):'未找到';
 return '未找到';
}
const out=[['題號','類型','問題','期望結果','可接受資料','舊版結果','舊版判定','新版結果','新版判定']];
const sum={old:{},new:{}};
for(const row of rows){const o=oldSearch(row.q),n=newSearch(row.q);const jo=judge(row,o),jn=judge(row,n);
 sum.old[jo]=(sum.old[jo]||0)+1;sum.new[jn]=(sum.new[jn]||0)+1;
 const fmt=r=>r.mode==='removed'?'已移除':r.mode==='answer'?`答:${r.top}`:r.mode==='related'?`相關:${r.rel.join('/')}`:'查無依據';
 out.push([row.no,row.type,row.q,row.exp,row.acc.join('|'),fmt(o),jo,fmt(n),jn]);
 if(process.argv[3]==='-v' && jn!=='正確') console.log(row.no,row.q,'|',row.exp,row.acc.join('|'),'=>',fmt(n),jn);}
console.log('舊版',sum.old);console.log('新版',sum.new);
if(process.argv[4]) fs.writeFileSync(process.argv[4],'﻿'+out.map(r=>r.map(c=>/[",\n]/.test(c)?'"'+c.replace(/"/g,'""')+'"':c).join(',')).join('\n'));
