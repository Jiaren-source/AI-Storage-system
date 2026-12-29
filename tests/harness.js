const fs=require('fs');const K=require('../js/search.js');
const h=fs.readFileSync(require('path').join(__dirname,'..','index.html'),'utf8');
const s=h.indexOf('const KB = ['),e=h.indexOf('const FAQ = [');
const URL={MGMT:'',RULES:'',FAQ:'',WPCA:'',SUBST:''};
const topics=eval(h.slice(s+11,e).trim().replace(/;\s*\/\*[\s\S]*$/,'').replace(/;\s*$/,''));
const B=require('path').join(__dirname,'..','data')+'/';
const data={faq:JSON.parse(fs.readFileSync(B+'faq.json')),regulations:JSON.parse(fs.readFileSync(B+'regulations.json')),synonyms:JSON.parse(fs.readFileSync(B+'synonyms.json')),topics};
module.exports=(cfg)=>K.create(data,cfg);
if(require.main===module){const S=module.exports();
 for(const q of process.argv.slice(2)){const r=S.search(q);const b=r.ranked&&r.ranked[0];
  console.log(q,'=>',r.mode,r.top?r.top.id:'',b?`cov=${b.cover.toFixed(2)} t=${b.tcover.toFixed(2)}`:'','| rel:',r.related.map(d=>d.id).join(','));
  if(r.ranked) console.log('    ',r.ranked.slice(0,4).map(x=>`${x.d.id}:${x.s.toFixed(1)}/${x.cover.toFixed(2)}/${x.tcover.toFixed(2)}`).join('  '));}}
