/** The owner's page of numbers. It holds none itself: they need the key. */
export const STATS_PAGE = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>BaseWar numbers</title>
<style>body{font:15px system-ui;margin:24px;max-width:1100px;color:#14203a}table{border-collapse:collapse;margin:14px 0 26px;width:100%}th,td{padding:7px 10px;text-align:right;border-bottom:1px solid #dde}th:first-child,td:first-child{text-align:left}th{background:#f2f4fa}small{color:#667}input{font:inherit;padding:8px;width:320px}button{font:inherit;padding:8px 16px}.wide{overflow-x:auto}</style>
<h1>BaseWar numbers</h1><form id="f" hidden><input id="k" type="password" placeholder="Key" autocomplete="current-password"> <button>Show</button> <span id="e"></span></form><div id="o"></div>
<script>
const $=(i)=>document.getElementById(i),E=(t,x)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;return e};
const COLS=[['Visitors','visitors'],['Page loads','page loads'],['New players','new'],['Players','players'],['Games','games'],['Played 1+ min','played a minute'],['Played again','played again'],['Signed up','signed up'],['Returned from yesterday','back next day'],['Minutes played','seconds']];
function table(head,rows){const w=E('div'),t=E('table'),h=E('tr');w.className='wide';h.append(...head.map(x=>E('th',x)));t.append(h,...rows.map(r=>{const l=E('tr');l.append(...r.map(x=>E('td',x)));return l}));w.append(t);return w}
async function show(){const key=localStorage.getItem('statskey');if(!key){$('f').hidden=false;return}
const r=await fetch('/api/stats',{headers:{Authorization:'Bearer '+key}});if(!r.ok){localStorage.removeItem('statskey');$('f').hidden=false;$('e').textContent='That key is wrong.';return}
const d=await r.json(),days={},from={};for(const{day,name,n}of d.rows){if(name.startsWith('from '))from[name.slice(5)]=(from[name.slice(5)]||0)+n;else(days[day]??={})[name]=n}
const pct=(a,b)=>b?Math.round(100*a/b)+'%':'';
$('f').hidden=true;$('o').replaceChildren(E('p',d.accounts.n+' player records, '+(d.accounts.google+d.accounts.crazygames)+' signed in.'),
table(['Day (UTC)',...COLS.map(c=>c[0]),'% who came back'],Object.keys(days).sort((a,b)=>b-a).map(k=>{const v=days[k],next=days[+k+1];return[new Date(k*864e5).toISOString().slice(0,10),...COLS.map(c=>Math.round((v[c[1]]||0)/(c[1]=='seconds'?60:1)).toLocaleString()),+k<d.today?pct(next?.['back next day']||0,v.new):'']})),
E('h2','Where visitors came from (30 days)'),table(['Website','Visitors'],Object.entries(from).sort((a,b)=>b[1]-a[1]).slice(0,30)),E('small','Visitors are counted once a day. "% who came back" is the share of that day\\'s new players who played again the day after.'))}
$('f').onsubmit=(e)=>{e.preventDefault();localStorage.setItem('statskey',$('k').value.trim());show()};show();
</script></html>`;
