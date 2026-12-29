// 116 年起規定「三條一次列出」測試：node tests/year116.js
const fs=require('fs'),path=require('path');
const S=require('./harness.js')();
let bad=0;
fs.readFileSync(path.join(__dirname,'year116_questions.csv'),'utf8').trim().split(/\r?\n/).slice(1).forEach(l=>{
  const [no,,q,exp]=l.split(',');const r=S.search(q);
  const got=r.combined?'combined':'single';
  const ok=got===exp&&(!r.combined||r.combined.map(d=>d.id).join()==='MGMT-17,MGMT-27,MGMT-32');
  if(!ok) bad++;console.log(ok?'✓':'✗',no,q,'=>',got);
});
process.exit(bad?1:0);
