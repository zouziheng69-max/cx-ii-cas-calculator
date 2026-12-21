/* 按验收要求逐项做真实操作测试。用法：node spec.js <m|d> <desk|phone|land> [测试编号...] */
const fs = require('fs');
const { Page, sleep, T, fresh, depth } = require('./lib.js');
const [build = 'm', mode = 'desk', ...only] = process.argv.slice(2);
const URL_ = `http://127.0.0.1:${process.env.HTTP_PORT || 8765}/${build}.html`;
const VIEW = { desk: [1512, 771, false, 1], phone: [390, 844, true, 3], land: [844, 390, true, 3] }[mode];
const OUT = `out/${build}-${mode}.json`, SHOT = n => `shots/${build}-${mode}-${n}.png`;
const norm = s => String(s ?? '').replace(/−/g, '-').replace(/∣/g, '|').replace(/\s+/g, '');
const results = [];

function rec(id, keys, expect) {
  const r = { id, mode, build, keys, expect, actual: '', pass: null, checks: [] };
  r.check = (what, ok, detail = '') => { r.checks.push({ what, ok: !!ok, detail: String(detail) }); return ok; };
  r.done = (ok, actual) => { r.actual = actual; r.pass = !!ok && r.checks.every(c => c.ok); results.push(r); log(r); return r; };
  r.skip = why => { r.actual = why; r.pass = 'untested'; results.push(r); log(r); return r; };
  return r;
}
function log(r) {
  console.log(`${r.pass === true ? 'PASS' : r.pass === 'untested' ? 'SKIP' : 'FAIL'} ${r.id} [${r.keys}] → ${r.actual}`);
  for (const c of r.checks) if (!c.ok) console.log(`     ✗ ${c.what}: ${c.detail}`);
}

/* ---------- 读屏 ---------- */
const labels = p => p.read(`(()=>{const ser=n=>{if(n.nodeType===3)return n.textContent.replace(/[\\u2061-\\u2064]/g,'');if(n.nodeType!==1)return '';const t=n.tagName.toLowerCase(),k=[...n.children];if(t==='annotation')return '';if(t==='msup')return ser(k[0])+'^{'+ser(k[1])+'}';if(t==='msub')return ser(k[0])+'_{'+ser(k[1])+'}';if(t==='mfrac')return '('+ser(k[0])+')/('+ser(k[1])+')';if(t==='msqrt')return '√('+k.map(ser).join('')+')';return [...n.childNodes].map(ser).join('')};
 const cv=document.querySelector('#plane');if(!cv)return null;const c=cv.getBoundingClientRect();
 return {canvas:{l:c.left,t:c.top,r:c.right,b:c.bottom},labels:[...document.querySelectorAll('#fnLabels .fl')].map(e=>{const b=e.getBoundingClientRect();return {f:+e.dataset.f,hidden:e.hidden,vis:(e.querySelector('math')?ser(e.querySelector('math')):e.textContent).replace(/\\s+/g,''),l:b.left,t:b.top,r:b.right,b:b.bottom,color:e.style.color}})}})()`);
const entry = p => p.read(`(()=>{const e=document.querySelector('#entry');return {shown:!!e&&!e.hidden,fn:document.querySelector('#fn')?.textContent||''}})()`);
const table = p => p.read(`(()=>{const q=document.querySelector('#valueTable');if(!q||q.hidden)return null;const h=[...q.querySelectorAll('thead th')].map(t=>t.textContent.trim());const rows=[...q.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(td=>td.textContent.trim()));return {h,rows}})()`);
const toast = p => p.read(`(()=>{const t=document.querySelector('#toast');return t&&!t.hidden?t.textContent:''})()`);
/* 只读：图像窗口范围（用来把数学坐标换成屏幕点击位置）和分析结果标记 */
const win = p => p.read(`(()=>{const c=document.querySelector('#plane').getBoundingClientRect();return {l:G.l,r:G.r,b:G.b,t:G.t,W:G.W,H:G.H,cl:c.left,ct:c.top,cw:c.width,ch:c.height}})()`);
const toScreen = (w, x, y) => [w.cl + (x - w.l) / (w.r - w.l) * w.cw, w.ct + (w.t - y) / (w.t - w.b) * w.ch];

/* ---------- 操作 ---------- */
async function newPage(t, letter) { await fresh(t.p, URL_); t.keys = null; const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); await t.press((onHome ? '' : 'home ') + letter); await sleep(250); t.keys = null; }
async function clickLabel(t, f) {
  const L = await labels(t.p), l = L?.labels.find(o => o.f === f && !o.hidden);
  if (!l) return false;
  await t.at((l.l + l.r) / 2, (l.t + l.b) / 2); await sleep(150); return true;
}
async function openTable(t) { await t.press('menu'); await t.clickText(/^7\s*Table/); await t.clickText(/Split-screen Table/); await sleep(250); }
function rowAt(tb, x) { return tb?.rows.find(r => Number(r[0]) === x); }
async function palette(t, key, i) { await t.press(key); await sleep(150); const r = await t.p.read(`(()=>{const b=[...document.querySelectorAll('.palette button')][${i}];if(!b)return null;const q=b.getBoundingClientRect();return [q.left+q.width/2,q.top+q.height/2,b.title||b.textContent]})()`); if (!r) throw Error('面板没有第 ' + i + ' 项'); await t.at(r[0], r[1]); await sleep(150); return r[2]; }
async function glyph(t, ch, k = 0) { const g = await t.p.read(require('./lib.js').READ_GLYPHS(ch)); return g[k]; }
async function curveHits(t, f, col, xs) {
  /* 在画布上取样：曲线应经过 (x, f(x)) 对应的像素（只读像素） */
  const w = await win(t.p), pts = xs.map(x => [x, f(x)]).filter(([x, y]) => y > w.b && y < w.t);
  return t.p.read(`(()=>{const cv=document.querySelector('#plane'),c=cv.getContext('2d'),k=cv.width/${w.cw},col=${JSON.stringify(col)};
   const want=(()=>{const d=document.createElement('div');d.style.color=col;document.body.append(d);const m=getComputedStyle(d).color.match(/\\d+/g).map(Number);d.remove();return m})();
   return ${JSON.stringify(pts)}.map(([x,y])=>{const px=(x-(${w.l}))/(${w.r - w.l})*${w.cw},py=((${w.t})-y)/(${w.t - w.b})*${w.ch};const d=c.getImageData(Math.round(px*k)-4*k,Math.round(py*k)-4*k,8*k,8*k).data;
    for(let i=0;i<d.length;i+=4)if(Math.abs(d[i]-want[0])<60&&Math.abs(d[i+1]-want[1])<60&&Math.abs(d[i+2]-want[2])<60&&d[i+3]>100)return true;return false})})()`);
}

/* ---------- 测试 ---------- */
const tests = {};
const typed = async (t, r, keys, wantVal, wantVis, wantDepth) => {
  await t.press(keys); const f = await t.field();
  if (wantVal != null) r.check(`${keys} 后内容`, f.value === wantVal, `${f.value}（应为 ${wantVal}）`);
  if (wantVis != null) r.check(`${keys} 后显示`, norm(f.vis) === norm(wantVis), `${f.vis}（应为 ${wantVis}）`);
  if (wantDepth != null) r.check(`${keys} 后光标层级`, depth(f.value, f.a) === wantDepth, `第 ${depth(f.value, f.a)} 层（应为第 ${wantDepth} 层，0=主行）`);
  const pr = await t.probe(); r.check(`${keys} 后：光标处即落字处`, pr.ok, pr.why);
  return f;
};

tests['01'] = async t => { const r = rec('01', 'X → x² → + → 1', 'x²+1'); await newPage(t, 'B');
  await typed(t, r, 'X x²', 'x^(2)', 'x^{2}', 0); const f = await typed(t, r, '+ 1', 'x^(2)+1', 'x^{2}+1', 0);
  return r.done(true, `显示 ${f.vis}`); };
tests['02'] = async t => { const r = rec('02', 'X → ^ → 2 → + → 1', 'x^(2+1)'); await newPage(t, 'B');
  await typed(t, r, 'X ^ 2', 'x^(2)', 'x^{2}', 1); const f = await typed(t, r, '+ 1', 'x^(2+1)', 'x^{2+1}', 1);
  return r.done(true, `显示 ${f.vis}`); };
tests['03'] = async t => { const r = rec('03', 'X → ^ → 2 → ↓ → + → 1', 'x²+1'); await newPage(t, 'B');
  await typed(t, r, 'X ^ 2', 'x^(2)', 'x^{2}', 1); await typed(t, r, 'down', 'x^(2)', 'x^{2}', 0); const f = await typed(t, r, '+ 1', 'x^(2)+1', 'x^{2}+1', 0);
  return r.done(true, `显示 ${f.vis}`); };
tests['04'] = async t => { const r = rec('04', 'X → ^ → 2 → → → + → 1', 'x²+1'); await newPage(t, 'B');
  await typed(t, r, 'X ^ 2', 'x^(2)', 'x^{2}', 1); await typed(t, r, 'right', 'x^(2)', 'x^{2}', 0); const f = await typed(t, r, '+ 1', 'x^(2)+1', 'x^{2}+1', 0);
  return r.done(true, `显示 ${f.vis}`); };
tests['04b'] = async t => { const r = rec('04b', 'X → ^ → 2 → → → 3（退出后再输数字）', 'x²·3，3 不进指数'); await newPage(t, 'B');
  await typed(t, r, 'X ^ 2 right', 'x^(2)', 'x^{2}', 0); const f = await typed(t, r, '3', 'x^(2)3', 'x^{2}3', 0);
  return r.done(true, `显示 ${f.vis}`); };
tests['05'] = async t => { const r = rec('05', 'X → ^ → 2 → 3', 'x^23'); await newPage(t, 'B');
  const f = await typed(t, r, 'X ^ 2 3', 'x^(23)', 'x^{23}', 1); return r.done(true, `显示 ${f.vis}`); };
tests['06'] = async t => { const r = rec('06', 'X → ^ → 2 → del → 3', 'x³'); await newPage(t, 'B');
  await typed(t, r, 'X ^ 2 del', 'x^()', 'x^{□}', 1); const f = await typed(t, r, '3', 'x^(3)', 'x^{3}', 1);
  return r.done(true, `显示 ${f.vis}`); };
tests['06b'] = async t => { const r = rec('06b', 'X → ^ → 2 → del → del → del（删光指数再删）', '不误删底数之外的内容'); await newPage(t, 'B');
  await typed(t, r, '2 + X ^ 2', '2+x^(2)', '2+x^{2}', 1); await typed(t, r, 'del', '2+x^()', '2+x^{□}', 1); await typed(t, r, 'del', '2+x', '2+x', 0);
  const f = await typed(t, r, 'del', '2+', null, 0); return r.done(true, `内容 ${f.value}`); };
tests['07'] = async t => { const r = rec('07', '输入 x²+1 → 点指数 2 → del → 3；双击 3 → 4' + (t.p.touch ? '' : '；拖选“+1” → − 5'), 'x³+1 → x⁴+1' + (t.p.touch ? '' : ' → x⁴−5')); await newPage(t, 'B');
  await typed(t, r, 'X x² + 1', 'x^(2)+1', 'x^{2}+1', 0);
  let g = await glyph(t, '2'); await t.at((g.l + g.r) / 2, (g.t + g.b) / 2); await sleep(100); let f = await t.field();
  r.check('点指数 2 后光标在指数里', depth(f.value, f.a) === 1, `位置 ${f.a}，第 ${depth(f.value, f.a)} 层`);
  let pr = await t.probe(); r.check('点击后：光标处即落字处', pr.ok, pr.why);
  f = await typed(t, r, 'del 3', 'x^(3)+1', 'x^{3}+1', 1);
  g = await glyph(t, '3'); if (t.p.touch) { await t.p.tap((g.l + g.r) / 2, (g.t + g.b) / 2); await t.p.tap((g.l + g.r) / 2, (g.t + g.b) / 2); } else await t.p.click((g.l + g.r) / 2, (g.t + g.b) / 2, 2);
  f = await t.field(); r.check('双击 3 选中 3', f.a === 3 && f.b === 4, `选区 ${f.a}–${f.b}`);
  await t.press('4'); f = await t.field(); r.check('选中后输入 4 替换', f.value === 'x^(4)+1' && norm(f.vis) === 'x^{4}+1', `${f.value} / ${f.vis}`);
  if (!t.p.touch) {
    const a = await glyph(t, '+'), b = await glyph(t, '1');
    await t.p.drag(a.l - 1, (a.t + a.b) / 2, b.r + 1, (b.t + b.b) / 2, 6); f = await t.field();
    r.check('拖选 “+1”', f.value.slice(f.a, f.b) === '+1', `选中「${f.value.slice(f.a, f.b)}」`);
    await t.press('− 5'); f = await t.field(); r.check('拖选后替换为 −5', f.value === 'x^(4)-5' && norm(f.vis) === 'x^{4}-5', `${f.value} / ${f.vis}`);
  }
  return r.done(true, `显示 ${f.vis}`); };
tests['08'] = async t => { const r = rec('08', 'x^(2x+1)：逐位置检查 + 上下左右进出 + 插入/删除/替换', '每次光标与落字一致'); await newPage(t, 'B');
  await typed(t, r, 'X ^ 2 X + 1', 'x^(2x+1)', 'x^{2x+1}', 1);
  const sw = await t.sweep(); r.check(`← 走遍 ${sw.stops.length} 个位置`, !sw.fails.length, sw.fails.join('；'));
  for (let n = 0; n < 20; n++) { const a = (await t.field()).a; await t.press('right'); if ((await t.field()).a === a) break; }
  await typed(t, r, 'up', 'x^(2x+1)', null, 1); await typed(t, r, 'del', 'x^(2x+)', null, 1); await typed(t, r, '3', 'x^(2x+3)', 'x^{2x+3}', 1);
  await typed(t, r, 'left left', 'x^(2x+3)', null, 1); await typed(t, r, 'del', 'x^(2+3)', 'x^{2+3}', 1); await typed(t, r, '7', 'x^(27+3)', 'x^{27+3}', 1);
  await typed(t, r, 'down', 'x^(27+3)', null, 0); const f = await typed(t, r, '+ 1', 'x^(27+3)+1', 'x^{27+3}+1', 0);
  return r.done(true, `显示 ${f.vis}`); };
tests['09'] = async t => { const r = rec('09', 'X → ^ → X → ^ → 2，逐层 ↓ 退出并输入', 'x^(x²+1)+2'); await newPage(t, 'B');
  await typed(t, r, 'X ^ X ^ 2', 'x^(x^(2))', 'x^{x^{2}}', 2); await typed(t, r, 'down', null, null, 1); await typed(t, r, '+ 1', 'x^(x^(2)+1)', 'x^{x^{2}+1}', 1);
  await typed(t, r, 'down', null, null, 0); const f = await typed(t, r, '+ 2', 'x^(x^(2)+1)+2', 'x^{x^{2}+1}+2', 0);
  await typed(t, r, 'up', null, null, 1);
  const sw = await t.sweep(); r.check(`← 走遍 ${sw.stops.length} 个位置`, !sw.fails.length, sw.fails.join('；'));
  return r.done(true, `显示 ${f.vis}`); };
tests['10'] = async t => { const r = rec('10', 'home → B → X → x² → enter；点图上 f1(x)=x² → ← del 3 → enter；菜单打开数值表', '标签、曲线、数值表都变成 x³'); await newPage(t, 'B');
  await t.press('X x² enter'); let L = await labels(t.p); r.check('标签 f1(x)=x²', norm(L.labels[0]?.vis) === 'f1(x)=x^{2}', L.labels[0]?.vis);
  r.check('点之前编辑行是关的', !(await entry(t.p)).shown);
  r.check('点到了标签', await clickLabel(t, 0)); let e = await entry(t.p), f = await t.field();
  r.check('打开 f1 的编辑行', e.shown && e.fn === 'f1(x)=', `${e.shown} ${e.fn}`); r.check('完整保留原式', f.value === 'x^(2)', f.value); r.check('自动获得焦点', f.focus);
  r.check('光标在末尾主行', f.a === f.value.length && depth(f.value, f.a) === 0, `位置 ${f.a}`);
  await typed(t, r, 'left', null, null, 1); await typed(t, r, 'del 3', 'x^(3)', 'x^{3}', 1); await t.press('enter'); await sleep(150);
  L = await labels(t.p); r.check('标签更新为 x³', norm(L.labels[0]?.vis) === 'f1(x)=x^{3}', L.labels[0]?.vis); r.check('编辑行关闭', !(await entry(t.p)).shown);
  const hits = await curveHits(t, x => x ** 3, L.labels[0].color, [-1.5, -1, 0.5, 1, 1.5]); r.check('曲线经过 x³ 的点', hits.every(Boolean), JSON.stringify(hits));
  await openTable(t); const tb = await table(t.p), row = rowAt(tb, 2); r.check('数值表 x=2 → 8', row && Number(row[1]) === 8, JSON.stringify(row));
  await t.p.shot(SHOT('10'));
  return r.done(true, `标签 ${L.labels[0]?.vis}，表 x=2 → ${row?.[1]}`); };
tests['11'] = async t => { const r = rec('11', 'f1=x²、f2=x+2；点 f1 改成 x³，点 f2 改成 x+3', '各自进入对应函数，互不影响'); await newPage(t, 'B');
  await t.press('X x² enter X + 2 enter'); await openTable(t);
  let L = await labels(t.p), lab = i => norm(L.labels.find(o => o.f === i)?.vis);
  r.check('两条标签', lab(0) === 'f1(x)=x^{2}' && lab(1) === 'f2(x)=x+2', `${lab(0)} | ${lab(1)}`);
  await clickLabel(t, 0); let e = await entry(t.p), f = await t.field(); r.check('点 f1 标签 → 编辑 f1', e.fn === 'f1(x)=' && f.value === 'x^(2)', `${e.fn} ${f.value}`);
  await t.press('left del 3 enter'); await clickLabel(t, 1); e = await entry(t.p); f = await t.field(); r.check('点 f2 标签 → 编辑 f2', e.fn === 'f2(x)=' && f.value === 'x+2', `${e.fn} ${f.value}`);
  await t.press('del 3 enter'); L = await labels(t.p);
  r.check('改后标签', lab(0) === 'f1(x)=x^{3}' && lab(1) === 'f2(x)=x+3', `${lab(0)} | ${lab(1)}`);
  const tb = await table(t.p), row = rowAt(tb, 2); r.check('数值表 x=2：f1=8、f2=5', row && Number(row[1]) === 8 && Number(row[2]) === 5, JSON.stringify(tb?.h) + ' ' + JSON.stringify(row));
  /* 编辑一条时点另一条：直接切换 */
  await clickLabel(t, 0); await clickLabel(t, 1); e = await entry(t.p); r.check('编辑 f1 时点 f2 标签 → 切到 f2', e.fn === 'f2(x)=', e.fn); await t.press('esc');
  await t.p.shot(SHOT('11'));
  return r.done(true, `${lab(0)}；${lab(1)}；x=2 → ${row?.[1]}, ${row?.[2]}`); };
tests['12'] = async t => { const r = rec('12', 'f1=x²；点标签 → + 5 → esc；再点标签', '原函数、图像、数值表不变；再打开是原式'); await newPage(t, 'B');
  await t.press('X x² enter'); await openTable(t); const before = rowAt(await table(t.p), 2);
  await clickLabel(t, 0); await t.press('+ 5'); let f = await t.field(); r.check('编辑中', f.value === 'x^(2)+5', f.value);
  await t.press('esc'); await sleep(100); const e = await entry(t.p), L = await labels(t.p), after = rowAt(await table(t.p), 2);
  r.check('esc 关闭编辑行', !e.shown); r.check('标签不变', norm(L.labels[0]?.vis) === 'f1(x)=x^{2}', L.labels[0]?.vis); r.check('数值表不变', JSON.stringify(before) === JSON.stringify(after), `${before} → ${after}`);
  const hits = await curveHits(t, x => x * x, L.labels[0].color, [-1.5, -1, 0.5, 1, 2]); r.check('曲线仍是 x²', hits.every(Boolean), JSON.stringify(hits));
  await clickLabel(t, 0); f = await t.field(); r.check('再打开是原式', f.value === 'x^(2)', f.value); await t.press('esc');
  return r.done(true, `标签 ${L.labels[0]?.vis}，x=2 → ${after?.[1]}`); };
tests['13'] = async t => { const r = rec('13', 'f1、f2；缩放、平移、改窗口大小后再点标签', '仍准确进入对应函数'); await newPage(t, 'B');
  await t.press('X x² enter X + 2 enter');
  const tryLab = async (why, f) => { const L = await labels(t.p); const l = L.labels.find(o => o.f === f && !o.hidden);
    if (!r.check(`${why}：标签 f${f + 1} 可见`, !!l)) return; const ok = l.l >= L.canvas.l - 1 && l.r <= L.canvas.r + 1 && l.t >= L.canvas.t - 1 && l.b <= L.canvas.b + 1; r.check(`${why}：标签在画布内`, ok, JSON.stringify([l.l, l.t, l.r, l.b].map(Math.round)));
    await clickLabel(t, f); const e = await entry(t.p); r.check(`${why}：点 f${f + 1} → 编辑 f${f + 1}`, e.shown && e.fn === `f${f + 1}(x)=`, e.fn); await t.press('esc'); };
  const c = (await labels(t.p)).canvas, mid = [(c.l + c.r) / 2, (c.t + c.b) / 2];
  if (t.p.touch) { await t.press('menu'); await t.clickText(/Window \/ Zoom/); await t.clickText(/Zoom - In/); await t.at(mid[0], mid[1]); } else await t.p.wheel(mid[0] - 40, mid[1] + 30, -360);
  await tryLab('放大后', 1); await tryLab('放大后', 0);
  await t.press('menu'); await t.clickText(/Window \/ Zoom/); await t.clickText(/Zoom - Out/); await t.at(mid[0], mid[1]); await sleep(150); await tryLab('缩小后', 0);
  const L0 = await labels(t.p); await t.p.drag(c.l + 30, c.b - 40, c.l + 110, c.b - 90, 10); const L1 = await labels(t.p);
  r.check('拖动画布确实平移了', JSON.stringify(L0.labels.map(o => Math.round(o.l))) !== JSON.stringify(L1.labels.map(o => Math.round(o.l))), '标签位置未变'); r.check('拖动画布不会打开编辑', !(await entry(t.p)).shown);
  await tryLab('平移后', 1);
  const l = L1.labels.find(o => o.f === 0 && !o.hidden); if (l) { await t.p.drag((l.l + l.r) / 2, (l.t + l.b) / 2, (l.l + l.r) / 2 - 60, (l.t + l.b) / 2 + 40, 8); r.check('从标签上开始拖动 = 平移，不打开编辑', !(await entry(t.p)).shown); }
  const [w, h, m, d] = VIEW; await t.p.viewport(Math.round(w * 0.85), Math.round(h * 0.9), { mobile: m, dpr: d }); t.keys = null; await sleep(300);
  await tryLab('窗口变小后', 0); await tryLab('窗口变小后', 1); await t.p.viewport(w, h, { mobile: m, dpr: d }); t.keys = null; await sleep(300); await tryLab('恢复窗口后', 1);
  await t.p.shot(SHOT('13'));
  return r.done(true, '见各检查项'); };
tests['14'] = async t => { const r = rec('14', 'f1=x²−1、f2=2−x²；菜单 → Analyze Graph → 零点/最小/最大/交点/dy/dx/积分', '结果正确，标签点击不干扰'); await newPage(t, 'B');
  await t.press('X x² − 1 enter 2 − X x² enter');
  const marks = () => t.p.read('JSON.parse(JSON.stringify(P.marks))');
  const run = async (name, re, picks, typedKeys, check) => {
    const n0 = (await marks()).length; await t.press('menu'); await t.clickText(/Analyze Graph/); await t.clickText(re); await sleep(100);
    for (const [x, y] of picks) { const w = await win(t.p); const [sx, sy] = toScreen(w, x, y); await t.at(sx, sy); await sleep(120); }
    for (const k of typedKeys) { await t.press(k); await sleep(80); }
    const ms = await marks(), m = ms[ms.length - 1], ok = ms.length > n0 && check(m); r.check(`${name}`, ok, m && ms.length > n0 ? (m.label || '') + ' ' + JSON.stringify({ x: m.x, y: m.y }) : '没有新结果；提示：' + (await toast(t.p)));
    r.check(`${name} 后没有误开编辑行`, !(await entry(t.p)).shown);
  };
  const f1 = x => x * x - 1, f2 = x => 2 - x * x, near = (a, b, e = 1e-4) => Math.abs(a - b) < e, num = m => Number(String(m.label || '').replace(/[^\d.eE+-]+/g, ' ').trim().split(' ').pop());
  await run('零点 f1，下界 0.3 上界 2（键入）', /Zero/, [[1.6, f1(1.6)]], ['0 . 3 enter', '2 enter'], m => near(m.x, 1) && near(m.y, 0));
  await run('最小值 f1，[-1,1]', /Minimum/, [[1.6, f1(1.6)]], ['(-) 1 enter', '1 enter'], m => near(m.x, 0, 1e-3) && near(m.y, -1));
  await run('最大值 f2，[-1,1]', /Maximum/, [[-1.6, f2(-1.6)]], ['(-) 1 enter', '1 enter'], m => near(m.x, 0, 1e-3) && near(m.y, 2));
  await run('交点 f1,f2（只有两条时自动选中），[0,2]', /Intersection/, [], ['0 enter', '2 enter'], m => near(m.x, Math.sqrt(1.5)) && near(m.y, 0.5));
  await run('dy/dx f1 在 x=1', /dy\/dx/, [[1.6, f1(1.6)]], ['1 enter'], m => near(m.x, 1) && near(num(m), 2));
  await run('积分 f1，[0,1]', /^6\s*Integral/, [[1.6, f1(1.6)]], ['0 enter', '1 enter'], m => near(num(m), -2 / 3, 1e-5));
  /* 工具进行中点到标签：应当被工具当作取点，而不是打开编辑 */
  await t.press('menu'); await t.clickText(/Analyze Graph/); await t.clickText(/Zero/); await clickLabel(t, 0);
  r.check('工具进行中点标签不打开编辑', !(await entry(t.p)).shown); await t.press('esc'); await t.press('esc');
  await t.p.shot(SHOT('14'));
  r.check('分析后标签点击仍可用', (await clickLabel(t, 1)) && (await entry(t.p)).fn === 'f2(x)=', (await entry(t.p)).fn); await t.press('esc');
  return r.done(true, '见各检查项'); };
tests['15'] = async t => { const r = rec('15', '计算器连算 20 条 → 多层分数 → 积分模板 → 4×4 矩阵', '正在编辑的式子与光标始终完整可见'); await newPage(t, 'A');
  for (let i = 1; i <= 20; i++) await t.press(String(i % 10) + ' + ' + String((i * 7) % 10) + ' enter');
  const vis = async why => { const v = await t.p.read(`(()=>{const h=document.querySelector('#history').getBoundingClientRect(),el=document.querySelector('#expr'),s=el.closest('.mathshell').getBoundingClientRect(),c=el.closest('.mathshell').querySelector('.caret'),cr=c.hidden?null:c.getBoundingClientRect();return {h:[h.top,h.bottom],s:[s.top,s.bottom],c:cr&&[cr.top,cr.bottom],vh:innerHeight}})()`);
    const inH = (a, b) => a >= v.h[0] - 1 && b <= v.h[1] + 1, tall = v.s[1] - v.s[0] > v.h[1] - v.h[0];
    r.check(`${why}：输入式${tall ? '（比显示区高，检查光标）' : ''}完整可见`, (tall || inH(...v.s)) && (!v.c || inH(...v.c)), `显示区 ${v.h.map(Math.round)}，式子 ${v.s.map(Math.round)}，光标 ${v.c?.map(Math.round)}`); };
  await vis('20 条之后');
  await palette(t, 'templates', 0); await t.press('1 down'); await palette(t, 'templates', 0); await t.press('2 down'); await palette(t, 'templates', 0); await t.press('3 down 4');
  let f = await t.field(); r.check('三层分数内容', /\(1\)\/\(\(2\)\/\(\(3\)\/\(4\)\)\)/.test(f.value) || f.value.length > 8, f.value); await vis('三层分数'); await t.p.shot(SHOT('15a'));
  let pr = await t.probe(); r.check('三层分数：光标处即落字处', pr.ok, pr.why);
  await t.press('enter'); await vis('三层分数算完'); f = await t.field();
  await palette(t, 'templates', 21); await t.press('X x²'); await vis('积分模板'); pr = await t.probe(); r.check('积分模板：光标处即落字处', pr.ok, pr.why);
  await t.clear(); await palette(t, 'templates', 15); await sleep(200);
  await t.press('del 4 tab del 4 enter'); await sleep(200);
  f = await t.field(); r.check('矩阵已插入', /\[\[/.test(f.value), f.value); await vis('矩阵'); await t.p.shot(SHOT('15b'));
  for (const k of ['right', 'right', 'right', 'down', 'down', 'down']) { await t.press(k); await vis('矩阵里移动 ' + k); }
  return r.done(true, `最后内容 ${f.value.slice(0, 40)}`); };

tests['15L'] = async t => { const r = rec('15L', '侧栏点“Large Screen”切换显示模式 → 计算器连算 20 条 → 三层分数', '输入式与光标完整可见'); await newPage(t, 'A');
  const b = await t.p.read(`(()=>{const e=[...document.querySelectorAll('#rail button,#rail [title],#rail [aria-label]')].find(e=>/Large Screen|大屏/.test(e.title||e.getAttribute('aria-label')||e.textContent)&&e.offsetParent);if(!e)return null;const q=e.getBoundingClientRect();return [q.left+q.width/2,q.top+q.height/2]})()`);
  if (!b) return r.skip('这个尺寸下侧栏没有 Large Screen 按钮');
  const cls0 = await t.p.read('document.body.className'); await t.at(b[0], b[1]); await sleep(300); t.keys = null; const cls1 = await t.p.read('document.body.className');
  r.check('显示模式已切换', cls0 !== cls1, `${cls0} → ${cls1}`);
  for (let i = 1; i <= 20; i++) await t.press(String(i % 10) + ' × ' + String((i * 3) % 10) + ' enter');
  await palette(t, 'templates', 0); await t.press('1 down'); await palette(t, 'templates', 0); await t.press('2 down'); await palette(t, 'templates', 0); await t.press('3 down 4');
  const v = await t.p.read(`(()=>{const h=document.querySelector('#history').getBoundingClientRect(),el=document.querySelector('#expr'),s=el.closest('.mathshell').getBoundingClientRect(),c=el.closest('.mathshell').querySelector('.caret'),cr=c.hidden?null:c.getBoundingClientRect();return {h:[h.top,h.bottom],s:[s.top,s.bottom],c:cr&&[cr.top,cr.bottom]}})()`);
  const inH = (a, b) => a >= v.h[0] - 1 && b <= v.h[1] + 1;
  r.check('三层分数完整可见', inH(...v.s) && (!v.c || inH(...v.c)), `显示区 ${v.h.map(Math.round)}，式子 ${v.s.map(Math.round)}，光标 ${v.c?.map(Math.round)}`);
  const pr = await t.probe(); r.check('光标处即落字处', pr.ok, pr.why); await t.p.shot(SHOT('15L'));
  await t.at(b[0], b[1]); await sleep(200);
  return r.done(true, cls1 || '（无 class）'); };

/* 表格里的统计计算：与真机照片和 TI 参考手册对照 */
tests['ST'] = async t => {
  const r = rec('统计-表格', 'home → 1 新建 → 4 表格 → 输入 x、y 两列 → 光标 A1 → menu → Statistics → Stat Calculations → Two-Variable Statistics → X、Y 用 ▸ 选 x、y → OK；再做 Linear Regression (mx+b) 覆盖；改数据看联动', '与官方软件（2026-12-18 实测）一致：默认 X=a[]、结果列 b[]，B 有数据所以写到 C、D；覆盖前提示 Data Loss');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  /* 像人一样：单元格不在视野里就在表格上滑动，看得到了再点 */
  const cell = async (rr, cc) => {
    for (let k = 0; k < 20; k++) {
      const q = await t.p.read(`(()=>{const e=document.getElementById('cell_${rr}_${cc}');if(!e)return null;const b=e.getBoundingClientRect(),s=e.closest('.scroll'),a=s.getBoundingClientRect(),th=document.querySelector('#sheet thead').getBoundingClientRect(),top=${rr}<0?a.top:th.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.top>=top-1&&b.bottom<=a.bottom+1&&b.left>=a.left-1&&b.right<=a.right+1,dy:b.top<top-1?-1:b.bottom>a.bottom+1?1:0,dx:b.left<a.left-1?-1:b.right>a.right+1?1:0,cx:a.left+a.width/2,cy:(th.bottom+a.bottom)/2}})()`);
      if (!q) throw Error('no cell ' + rr + ',' + cc);
      if (q.ok) { await t.at(q.x, q.y); await sleep(60); return; }
      if (t.p.touch) await t.p.drag(q.cx, q.cy, q.cx - q.dx * 80, q.cy - q.dy * 80, 6); else await t.p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: q.cx, y: q.cy, deltaX: q.dx * 100, deltaY: q.dy * 100 });
      await sleep(250);
    }
    throw Error('滑动后仍看不到单元格 ' + rr + ',' + cc);
  };
  const val = (rr, cc) => t.p.read(`document.getElementById('cell_${rr}_${cc}')?.value??null`);
  const rowXY = async row => {
    for (let k = 0; k < 12; k++) {
      const q = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]'),b=e.getBoundingClientRect(),box=document.querySelector('#box')||document.querySelector('#panel');let a=box.getBoundingClientRect();const act=document.querySelector('#actions');const bottom=act?Math.min(a.bottom,act.getBoundingClientRect().top):a.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.top>=a.top&&b.bottom<=bottom,cx:a.left+a.width/2,cy:(a.top+bottom)/2}})()`);
      if (q.ok) return [q.x, q.y];
      if (t.p.touch) await t.p.drag(q.cx, q.cy + 60, q.cx, q.cy - 60, 6); else await t.p.wheel(q.cx, q.cy, 120);
    }
    throw Error('滚动后仍看不到第 ' + row + ' 栏');
  };
  const X = [2, 5, 13, 24, 33, 37, 42], Y = [10, 16, 30, 59, 76, 79, 82];
  await cell(-1, 0); await t.press('X enter'); await cell(-1, 1); await t.press('Y enter');
  await cell(0, 0); for (const v of X) await t.press(String(v).split('').join(' ') + ' enter');
  await cell(0, 1); for (const v of Y) await t.press(String(v).split('').join(' ') + ' enter');
  r.check('数据已输入', (await val(6, 0)) === '42' && (await val(6, 1)) === '82', `${await val(6, 0)} ${await val(6, 1)}`);
  await cell(0, 0);
  const openStat = async re => { await t.press('menu'); await t.clickText(/Statistics/); await t.clickText(/Stat Calculations/); await t.clickText(re); await sleep(200); };
  await openStat(/Two-Variable Statistics/);
  const dlg = () => t.p.read(`(()=>{const p=document.querySelector('#panel');return {title:document.querySelector('#heading')?.textContent,rows:[...p.querySelectorAll('.dialogRow')].map(r=>[r.querySelector('span').textContent.trim(),(r.querySelector('input,select')||{}).value]),combos:p.querySelectorAll('.combo').length,desc:p.querySelector('p')?.textContent||''}})()`);
  let d = await dlg(); r.check('对话框标题', d.title === 'Two-Variable Statistics', d.title);
  r.check('对话框栏位与真机一致', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['X List:', 'Y List:', 'Frequency List:', 'Category List:', 'Include Categories:', '1st Result Column:']), JSON.stringify(d.rows));
  r.check('默认值（官方实测）：X=a[]，Y 空，频数 1，第一结果列 b[]', d.rows[0][1] === 'a[]' && d.rows[1][1] === '' && d.rows[2][1] === '1' && d.rows[5][1] === 'b[]', JSON.stringify(d.rows.map(x => x[1])));
  r.check('X/Y/频数/类别/包括类别是可下拉的（官方 Q8：Include Categories 也是变量下拉）', d.combos === 5, d.combos);
  const pick = async (row, text) => { await rowXY(row); const b = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]').closest('.combo').querySelector('button').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(120); await t.clickText(new RegExp('^' + text + '$'), '#panel .comboList button'); };
  await pick(0, "'x"); await pick(1, "'y"); d = await dlg(); r.check('▸ 下拉选 \'x、\'y', d.rows[0][1] === "'x" && d.rows[1][1] === "'y", d.rows[0][1] + ' ' + d.rows[1][1]);
  await t.clickText(/^OK$/, '#actions button, #panel button, button'); await sleep(250);
  const col = async cc => { const out = []; for (let k = 0; k < 26; k++) out.push(await val(k, cc)); return out; };
  let C = await col(2), D = await col(3), F = await t.p.read(`document.getElementById('cell_f_3')?.value`);
  const want = ['Title', 'x̄', 'Σx', 'Σx²', 'sx := sₙ₋₁x', 'σx := σₙx', 'n', 'ȳ', 'Σy', 'Σy²', 'sy := sₙ₋₁y', 'σy := σₙy', 'Σxy', 'r', 'MinX', 'Q₁X', 'MedianX', 'Q₃X', 'MaxX', 'MinY', 'Q₁Y', 'MedianY', 'Q₃Y', 'MaxY', 'SSX := Σ(x-x̄)²', 'SSY := Σ(y-ȳ)²'];
  r.check('C 列名称（官方实测，结果列 b[] 落在数据上右移到 C）', JSON.stringify(C) === JSON.stringify(want), JSON.stringify(C));
  r.check('D 列与真机照片一致', D[0] === 'Two-Variable Statistics' && D[1] === '22.2857' && D[2] === '156.' && D[3] === '4996.' && D[4] === '15.9135' && D[5] === '14.733' && D[6] === '7.', JSON.stringify(D.slice(0, 7)));
  r.check('公式格', /^=TwoVar\('x,'y,1\): CopyVar Stat\., Stat1\.$/.test(F || ''), F);
  r.check('没有多余的确认页或结果弹窗', !(await t.p.read(`!!document.querySelector('#panel')?.offsetParent&&!document.querySelector('#cover').hidden`)));
  await t.p.shot(SHOT('ST-twovar'));
  /* 线性回归覆盖同一位置 */
  await cell(0, 0); await openStat(/Linear Regression \(mx\+b\)/);
  d = await dlg(); r.check('回归对话框栏位', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['X List:', 'Y List:', 'Save RegEqn to:', 'Frequency List:', 'Category List:', 'Include Categories:', '1st Result Column:']), JSON.stringify(d.rows.map(x => x[0])));
  r.check('第一结果列默认是光标右一列 b[]（官方实测）', d.rows[6][1] === 'b[]', d.rows[6][1]);
  await pick(0, "'x"); await pick(1, "'y");
  const res = await rowXY(6); await t.at(res[0], res[1]);
  for (let k = 0; k < 4; k++) await t.press('del'); await t.press('C ctrl ('); 
  d = await dlg(); r.check('第一结果列改成 c[]', d.rows[6][1].toLowerCase() === 'c[]', d.rows[6][1]);
  await t.clickText(/^OK$/, '#actions button, #panel button, button'); await sleep(250);
  d = await dlg(); r.check('目标列已有结果 → Data Loss 提示', d.title === 'Data Loss' && /overwrite data in the current column/.test(d.desc), d.title + ' / ' + d.desc);
  await t.clickText(/^Cancel$/, '#actions button, button'); await sleep(150);
  C = await col(2); r.check('取消后不改动', C[0] === 'Title' && C[1] === 'x̄', C.slice(0, 2).join(','));
  await cell(0, 0); await openStat(/Linear Regression \(mx\+b\)/); await pick(0, "'x"); await pick(1, "'y");
  const res2 = await rowXY(6); await t.at(res2[0], res2[1]);
  for (let k = 0; k < 4; k++) await t.press('del'); await t.press('C ctrl (');
  await t.clickText(/^OK$/, '#actions button, #panel button, button'); await sleep(200); await t.clickText(/^OK$/, '#actions button, button'); await sleep(250);
  C = await col(2); D = await col(3); F = await t.p.read(`document.getElementById('cell_f_3')?.value`);
  r.check('覆盖后 C 列（参考手册 LinRegMx 输出表）', JSON.stringify(C.slice(0, 7)) === JSON.stringify(['Title', 'RegEqn', 'm', 'b', 'r²', 'r', 'Resid']) && !C[7], JSON.stringify(C.slice(0, 9)));
  r.check('覆盖后 D 列与截图一致', D[0] === 'Linear Regression (mx+b)' && D[1] === 'm*x+b' && D[2] === '1.93259' && D[3] === '7.21662' && D[4] === '0.982254' && D[5] === '0.991088' && /^\{/.test(D[6] || ''), JSON.stringify(D.slice(0, 7)));
  r.check('公式格', /^=LinRegMx\('x,'y,1\): CopyVar Stat\., Stat2\.$/.test(F || ''), F);
  r.check('旧的双变量结果没有残留', !C[8] && !D[8], `${C[8]} ${D[8]}`);
  r.check('方程存到 f1', /1\.93259|1\.932/.test(await t.p.read('S.funcs[0]||""')), await t.p.read('S.funcs[0]||""'));
  await t.p.shot(SHOT('ST-linreg'));
  /* 改数据：结果联动 */
  await cell(0, 1); await t.press('del del 1 2 enter'); await sleep(150);
  D = await col(3); r.check('改 B1 为 12 后结果自动更新', D[2] !== '1.93259' && D[2] !== '', D.slice(2, 4).join(','));
  return r.done(true, 'C/D 两列：' + C.slice(0, 6).join(' | '));
};

/* 置信区间 / 检验的 Data 输入方式：与官方软件 Document3 实测同一流程、同一组数 */
tests['CI'] = async t => {
  const r = rec('区间与检验-Data', '表格输入 x、y → 光标 E1 → menu → Statistics → Confidence Intervals → t Interval... → Data Input Method 保持 Data → OK → List 用 ▸ 选 x → OK；光标 H1 → Stat Tests → t Test... → OK → μ0 改 20 → List 选 x → OK', '与官方实测一致：先问 Data Input Method（默认 Data）；栏位与默认值相同；结果 7.56822 / 37.0032 …，t 0.38002，PVal 0.717019');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  const cell = async (rr, cc) => {
    for (let k = 0; k < 20; k++) {
      const q = await t.p.read(`(()=>{const e=document.getElementById('cell_${rr}_${cc}');if(!e)return null;const b=e.getBoundingClientRect(),s=e.closest('.scroll'),a=s.getBoundingClientRect(),th=document.querySelector('#sheet thead').getBoundingClientRect(),top=${rr}<0?a.top:th.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.left>=a.left&&b.right<=a.right&&b.top>=top&&b.bottom<=a.bottom,cx:a.left+a.width/2,cy:a.top+a.height/2,dx:b.left<a.left?-1:b.right>a.right?1:0,dy:b.top<top?-1:b.bottom>a.bottom?1:0}})()`);
      if (!q) throw Error('no cell ' + rr + ',' + cc);
      if (q.ok) { await t.at(q.x, q.y); await sleep(60); return; }
      if (t.p.touch) await t.p.drag(q.cx, q.cy, q.cx - q.dx * 80, q.cy - q.dy * 80, 6); else await t.p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: q.cx, y: q.cy, deltaX: q.dx * 100, deltaY: q.dy * 100 });
      await sleep(250);
    }
    throw Error('滑动后仍看不到单元格 ' + rr + ',' + cc);
  };
  const val = (rr, cc) => t.p.read(`document.getElementById('cell_${rr}_${cc}')?.value??null`);
  const col = async cc => { const out = []; for (let k = 0; k < 9; k++) out.push(await val(k, cc)); return out; };
  const dlg = () => t.p.read(`(()=>{const p=document.querySelector('#panel');return {title:document.querySelector('#heading')?.textContent,rows:[...p.querySelectorAll('.dialogRow')].map(r=>{const e=r.querySelector('input,select');return [r.querySelector('span').textContent.trim(),e.tagName==='SELECT'?e.options[e.selectedIndex].textContent:e.value]})}})()`);
  const rowXY = async row => {
    for (let k = 0; k < 12; k++) {
      const q = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]'),b=e.getBoundingClientRect(),box=document.querySelector('#box')||document.querySelector('#panel');let a=box.getBoundingClientRect();const act=document.querySelector('#actions');const bottom=act?Math.min(a.bottom,act.getBoundingClientRect().top):a.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.top>=a.top&&b.bottom<=bottom,cx:a.left+a.width/2,cy:(a.top+bottom)/2}})()`);
      if (q.ok) return [q.x, q.y];
      if (t.p.touch) await t.p.drag(q.cx, q.cy + 60, q.cx, q.cy - 60, 6); else await t.p.wheel(q.cx, q.cy, 120);
    }
    throw Error('滚动后仍看不到第 ' + row + ' 栏');
  };
  const pick = async (row, text) => { await rowXY(row); const b = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]').closest('.combo').querySelector('button').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(120); await t.clickText(new RegExp('^' + text + '$'), '.comboList button'); await sleep(120); };
  const X = [2, 5, 13, 24, 33, 37, 42], Y = [10, 16, 30, 59, 76, 79, 82];
  await cell(-1, 0); await t.press('X enter'); await cell(-1, 1); await t.press('Y enter');
  await cell(0, 0); for (const v of X) await t.press(String(v).split('').join(' ') + ' enter');
  await cell(0, 1); for (const v of Y) await t.press(String(v).split('').join(' ') + ' enter');
  await cell(0, 4);
  await t.press('menu'); await t.clickText(/Statistics/); await t.clickText(/Confidence Intervals/); await t.clickText(/^[0-9A-Z]\s*t Interval/); await sleep(200);
  let d = await dlg(); r.check('先出 Data Input Method，默认 Data（官方实测）', d.title === 't Interval' && JSON.stringify(d.rows) === JSON.stringify([['Data Input Method:', 'Data']]), JSON.stringify(d));
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(200);
  d = await dlg(); r.check('Data 栏位与默认值（官方实测）', JSON.stringify(d.rows) === JSON.stringify([['List:', 'e[]'], ['Frequency List:', '1'], ['C Level:', '0.95'], ['1st Result Column:', 'f[]']]), JSON.stringify(d.rows));
  await pick(0, "'x"); await t.clickText(/^OK$/, '#actions button, button'); await sleep(250);
  let F = await col(5), G = await col(6);
  r.check('F 列名称（官方实测）', JSON.stringify(F.slice(0, 8)) === JSON.stringify(['Title', 'CLower', 'CUpper', 'x̄', 'ME', 'df', 'sx := sₙ₋₁x', 'n']), JSON.stringify(F));
  r.check('G 列数值（官方实测）', JSON.stringify(G.slice(0, 8)) === JSON.stringify(['t Interval', '7.56822', '37.0032', '22.2857', '14.7175', '6.', '15.9135', '7.']), JSON.stringify(G));
  let f = await t.p.read(`document.getElementById('cell_f_6')?.value`); r.check('公式格 =tInterval(…', /^=tInterval\('x,1,0\.95\)/.test(f || ''), f);
  await t.p.shot(SHOT('CI-tinterval'));
  await cell(0, 7);
  await t.press('menu'); await t.clickText(/Statistics/); await t.clickText(/Stat Tests/); await t.clickText(/^[0-9A-Z]\s*t Test/); await sleep(200);
  d = await dlg(); r.check('t Test 也先问输入方式', d.title === 't Test' && d.rows.length === 1 && d.rows[0][1] === 'Data', JSON.stringify(d));
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(200);
  d = await dlg(); r.check('t Test 栏位（官方实测）', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['μ0:', 'List:', 'Frequency List:', 'Alternate Hyp:', '1st Result Column:', 'Draw:']) && d.rows[1][1] === 'h[]' && d.rows[3][1] === 'Ha: μ ≠ μ0' && d.rows[4][1] === 'i[]', JSON.stringify(d.rows));
  const m0 = await rowXY(0); await t.at(m0[0], m0[1]); for (let k = 0; k < 3; k++) await t.press('del'); await t.press('2 0');
  await pick(1, "'x"); await t.clickText(/^OK$/, '#actions button, button'); await sleep(250);
  const I = await col(8), J = await col(9);
  r.check('I 列名称（官方实测）', JSON.stringify(I.slice(0, 8)) === JSON.stringify(['Title', 'Alternate Hyp', 't', 'PVal', 'df', 'x̄', 'sx := sₙ₋₁x', 'n']), JSON.stringify(I));
  r.check('J 列数值（官方实测）', JSON.stringify(J.slice(0, 8)) === JSON.stringify(['t Test', 'μ ≠ μ0', '0.38002', '0.717019', '6.', '22.2857', '15.9135', '7.']), JSON.stringify(J));
  f = await t.p.read(`document.getElementById('cell_f_9')?.value`); r.check('公式格 =tTest(20,…', /^=tTest\(20,'x,1,0\)/.test(f || ''), f);
  await t.p.shot(SHOT('CI-ttest'));
  return r.done(true, G.slice(1, 3).join(' / ') + '；t ' + J[2] + ' PVal ' + J[3]);
};
tests['DS'] = async t => {
  const r = rec('数据与统计-设置/窗口/数值/正态', 'D&S 页：Histogram → Analyze → Show Normal PDF；Scatter Plot → Regression → Show Linear；Settings… 勾 Diagnostics；Window Settings…；Plot Value', '菜单位置与官方截图一致；对话框栏位：Display Digits=Auto、Diagnostics；XMin/XMax/YMin/YMax');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  const cell = async (rr, cc) => {
    for (let k = 0; k < 20; k++) {
      const q = await t.p.read(`(()=>{const e=document.getElementById('cell_${rr}_${cc}');if(!e)return null;const b=e.getBoundingClientRect(),s=e.closest('.scroll'),a=s.getBoundingClientRect(),th=document.querySelector('#sheet thead').getBoundingClientRect(),top=${rr}<0?a.top:th.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.left>=a.left&&b.right<=a.right&&b.top>=top&&b.bottom<=a.bottom,cx:a.left+a.width/2,cy:a.top+a.height/2,dx:b.left<a.left?-1:b.right>a.right?1:0,dy:b.top<top?-1:b.bottom>a.bottom?1:0}})()`);
      if (!q) throw Error('no cell ' + rr + ',' + cc);
      if (q.ok) { await t.at(q.x, q.y); await sleep(60); return; }
      if (t.p.touch) await t.p.drag(q.cx, q.cy, q.cx - q.dx * 80, q.cy - q.dy * 80, 6); else await t.p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: q.cx, y: q.cy, deltaX: q.dx * 100, deltaY: q.dy * 100 });
      await sleep(250);
    }
    throw Error('滑动后仍看不到单元格 ' + rr + ',' + cc);
  };
  const val = (rr, cc) => t.p.read(`document.getElementById('cell_${rr}_${cc}')?.value??null`);
  const col = async cc => { const out = []; for (let k = 0; k < 9; k++) out.push(await val(k, cc)); return out; };
  const dlg = () => t.p.read(`(()=>{const p=document.querySelector('#panel');return {title:document.querySelector('#heading')?.textContent,rows:[...p.querySelectorAll('.dialogRow')].map(r=>{const e=r.querySelector('input,select');return [r.querySelector('span').textContent.trim(),e.tagName==='SELECT'?e.options[e.selectedIndex].textContent:e.value]})}})()`);
  const rowXY = async row => {
    for (let k = 0; k < 12; k++) {
      const q = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]'),b=e.getBoundingClientRect(),box=document.querySelector('#box')||document.querySelector('#panel');let a=box.getBoundingClientRect();const act=document.querySelector('#actions');const bottom=act?Math.min(a.bottom,act.getBoundingClientRect().top):a.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.top>=a.top&&b.bottom<=bottom,cx:a.left+a.width/2,cy:(a.top+bottom)/2}})()`);
      if (q.ok) return [q.x, q.y];
      if (t.p.touch) await t.p.drag(q.cx, q.cy + 60, q.cx, q.cy - 60, 6); else await t.p.wheel(q.cx, q.cy, 120);
    }
    throw Error('滚动后仍看不到第 ' + row + ' 栏');
  };
  const pick = async (row, text) => { await rowXY(row); const b = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]').closest('.combo').querySelector('button').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(120); await t.clickText(new RegExp('^' + text + '$'), '.comboList button'); await sleep(120); };
  const X = [2, 5, 13, 24, 33, 37, 42], Y = [10, 16, 30, 59, 76, 79, 82];
  await cell(-1, 0); await t.press('X enter'); await cell(-1, 1); await t.press('Y enter');
  await cell(0, 0); for (const v of X) await t.press(String(v).split('').join(' ') + ' enter');
  await cell(0, 1); for (const v of Y) await t.press(String(v).split('').join(' ') + ' enter');

  await t.press('ctrl doc'); await sleep(250); await t.clickText(/Add Data & Statistics/); await sleep(400);
  const menu = async (...path) => { await t.press('menu'); for (const re of path) await t.clickText(re); await sleep(250); };
  await menu(/Plot Type/, /Histogram/); await menu(/Analyze/, /Show Normal PDF/);
  await t.p.shot(SHOT('DS-npdf'));
  await t.press('menu'); await t.clickText(/Analyze/); const hide = await t.p.read(`[...document.querySelectorAll('.pop .item')].some(e=>/Hide Normal PDF/.test(e.textContent))`); r.check('打开后菜单项变成 Hide Normal PDF', hide, hide); await t.press('esc esc');
  await menu(/Plot Type/, /Scatter Plot/);
  await t.press('menu'); await t.clickText(/Analyze/); const off = await t.p.read(`[...document.querySelectorAll('.pop .item')].find(e=>/Normal PDF/.test(e.textContent))?.classList.contains('na')`); r.check('散点图时 Show Normal PDF 灰显（官方截图）', off === true, off); await t.press('esc esc');
  await menu(/Analyze/, /Regression/, /Show Linear \(mx\+b\)/);
  await menu(/Settings/);
  let d = await dlg(); r.check('Settings 对话框（官方截图）', d.title === 'Data & Statistics Settings' && JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['Display Digits:', 'Diagnostics']) && d.rows[0][1] === 'Auto', JSON.stringify(d));
  const box = await t.p.read(`(()=>{const e=document.querySelector('#panel input[type=checkbox]').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(box[0], box[1]); await sleep(100);
  r.check('点一下勾上 Diagnostics', await t.p.read(`document.querySelector('#panel input[type=checkbox]').checked`));
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(250);
  await menu(/Window\/Zoom/, /Window Settings/);
  d = await dlg(); r.check('Window Settings 栏位', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['XMin:', 'XMax:', 'YMin:', 'YMax:']), JSON.stringify(d.rows));
  const x1 = await rowXY(1); await t.at(x1[0], x1[1]); await t.press('ctrl del'); await t.press('6 0'); await t.clickText(/^OK$/, '#actions button, button'); await sleep(250);
  await menu(/Analyze/, /Plot Value/);
  const v1 = await rowXY(0); await t.at(v1[0], v1[1]); await t.press('2 0'); await t.clickText(/^OK$/, '#actions button, button'); await sleep(300);
  r.check('对话框都已关闭、页面无报错', await t.p.read(`document.querySelector('#cover').hidden`));
  await t.p.shot(SHOT('DS-scatter'));
  return r.done(true, '截图 DS-npdf、DS-scatter');
};
tests['SH'] = async t => {
  const r = rec('表格-表头固定', 'home → 1 新建 → 表格 → 点 A1 → 屏幕键输入 1…20（每个后按 enter），表格随光标往下滚', '表头两行（列字母+列名、= 公式，官方样式）固定在顶上，有不透明底色，下面滚上来的数据不会透出来（用户手机截图反馈）');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  const c = await t.p.read(`(()=>{const b=document.getElementById('cell_0_0').getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`);
  await t.at(c[0], c[1]); await sleep(150);
  for (let i = 1; i <= 20; i++) { await t.press(String(i).split('').join(' ')); await t.press('enter'); }
  await sleep(300);
  const q = await t.p.read(`(()=>{const th=document.querySelector('#sheet thead'),hb=th.getBoundingClientRect(),s=th.closest('.scroll'),rows=[...th.rows];
    const alpha=e=>{const m=getComputedStyle(e).backgroundColor.match(/rgba?\\(([^)]*)\\)/);if(!m)return 0;const p=m[1].split(',');return p.length>3?+p[3]:1};
    const op=e=>alpha(e)>=1||[...e.querySelectorAll('input')].some(i=>alpha(i)>=1);
    const under=[...document.querySelectorAll('#sheet tbody tr')].filter(tr=>{const b=tr.getBoundingClientRect();return b.bottom>hb.top+2&&b.top<hb.bottom-2}).map(tr=>tr.querySelector('th')?.textContent);
    return {scrolled:s.scrollTop,pinned:Math.abs(hb.top-s.getBoundingClientRect().top)<2,rows:rows.length,under,clear:rows.slice(1).map(r=>[...r.cells].filter(c=>c.offsetParent&&!op(c)).length)}})()`);
  await t.p.shot(SHOT('SH'));
  r.check('表格已随光标往下滚（有数据行滚到表头底下）', q.scrolled > 0 && q.under.length > 0, JSON.stringify(q.under));
  r.check('表头两行（列字母+列名、= 公式，官方 K1/用户截图）固定在表格顶上', q.pinned && q.rows === 2, q.rows);
  r.check('变量名行、公式行每个格子都有不透明底色', q.clear.every(n => n === 0), JSON.stringify(q.clear));
  r.done(true, `滚动 ${q.scrolled}px；表头底下的行 ${q.under.join(',')}；透明格子数 ${JSON.stringify(q.clear)}`);
};
tests['FL'] = async t => {
  const r = rec('表格-填充', '表格输入 x、y → 点 E1 → 按键 = A 1 × 2 enter → 点 E1 → menu → Data → Fill → ↓ ↓ → enter', '与官方实测一致：虚线框扩到 E1:E3，enter 后 E2=10、E3=26，公式按相对引用');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  const cell = async (rr, cc) => {
    for (let k = 0; k < 20; k++) {
      const q = await t.p.read(`(()=>{const e=document.getElementById('cell_${rr}_${cc}');if(!e)return null;const b=e.getBoundingClientRect(),s=e.closest('.scroll'),a=s.getBoundingClientRect(),th=document.querySelector('#sheet thead').getBoundingClientRect(),top=${rr}<0?a.top:th.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.left>=a.left&&b.right<=a.right&&b.top>=top&&b.bottom<=a.bottom,cx:a.left+a.width/2,cy:a.top+a.height/2,dx:b.left<a.left?-1:b.right>a.right?1:0,dy:b.top<top?-1:b.bottom>a.bottom?1:0}})()`);
      if (!q) throw Error('no cell ' + rr + ',' + cc);
      if (q.ok) { await t.at(q.x, q.y); await sleep(60); return; }
      if (t.p.touch) await t.p.drag(q.cx, q.cy, q.cx - q.dx * 80, q.cy - q.dy * 80, 6); else await t.p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: q.cx, y: q.cy, deltaX: q.dx * 100, deltaY: q.dy * 100 });
      await sleep(250);
    }
    throw Error('滑动后仍看不到单元格 ' + rr + ',' + cc);
  };
  const val = (rr, cc) => t.p.read(`document.getElementById('cell_${rr}_${cc}')?.value??null`);
  const col = async cc => { const out = []; for (let k = 0; k < 9; k++) out.push(await val(k, cc)); return out; };
  const dlg = () => t.p.read(`(()=>{const p=document.querySelector('#panel');return {title:document.querySelector('#heading')?.textContent,rows:[...p.querySelectorAll('.dialogRow')].map(r=>{const e=r.querySelector('input,select');return [r.querySelector('span').textContent.trim(),e.tagName==='SELECT'?e.options[e.selectedIndex].textContent:e.value]})}})()`);
  const rowXY = async row => {
    for (let k = 0; k < 12; k++) {
      const q = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]'),b=e.getBoundingClientRect(),box=document.querySelector('#box')||document.querySelector('#panel');let a=box.getBoundingClientRect();const act=document.querySelector('#actions');const bottom=act?Math.min(a.bottom,act.getBoundingClientRect().top):a.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.top>=a.top&&b.bottom<=bottom,cx:a.left+a.width/2,cy:(a.top+bottom)/2}})()`);
      if (q.ok) return [q.x, q.y];
      if (t.p.touch) await t.p.drag(q.cx, q.cy + 60, q.cx, q.cy - 60, 6); else await t.p.wheel(q.cx, q.cy, 120);
    }
    throw Error('滚动后仍看不到第 ' + row + ' 栏');
  };
  const pick = async (row, text) => { await rowXY(row); const b = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]').closest('.combo').querySelector('button').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(120); await t.clickText(new RegExp('^' + text + '$'), '.comboList button'); await sleep(120); };
  const X = [2, 5, 13, 24, 33, 37, 42], Y = [10, 16, 30, 59, 76, 79, 82];
  await cell(-1, 0); await t.press('X enter'); await cell(-1, 1); await t.press('Y enter');
  await cell(0, 0); for (const v of X) await t.press(String(v).split('').join(' ') + ' enter');
  await cell(0, 1); for (const v of Y) await t.press(String(v).split('').join(' ') + ' enter');

  await cell(0, 4); await t.press('= A 1 × 2 enter'); await cell(0, 4);
  await t.press('menu'); await t.clickText(/^\d\s*Data/); await t.clickText(/^\d\s*Fill/); await sleep(200);
  await t.press('down down'); await sleep(150);
  const addr = await t.p.read(`document.querySelector('#addr').textContent`), boxes = await t.p.read(`document.querySelectorAll('#sheet td.fillRange').length`);
  r.check('↓↓ 后虚线框 E1:E3（官方状态栏同样显示范围）', addr === 'E1:E3' && boxes === 3, addr + ' ' + boxes);
  await t.p.shot(SHOT('FL-range'));
  await t.press('enter'); await sleep(250);
  const e = [await val(0, 4), await val(1, 4), await val(2, 4)];
  r.check('E2、E3 = 10、26（官方实测同一组数）；E1 仍是源公式（网页里获得焦点的格显示公式）', JSON.stringify(e) === JSON.stringify(['=a1*2', '10', '26']), JSON.stringify(e));
  await cell(2, 4); const f3 = await t.p.read(`document.getElementById('cell_2_4').value`); r.check('E3 公式是 =a3*2', f3 === '=a3*2', f3);
  return r.done(true, e.join(', '));
};
tests['HB'] = async t => {
  const r = rec('直方图组距/刻度与 Draw', 'x 列直方图 → Plot Properties ▸ Histogram Properties ▸ Bin Settings ▸ Equal Bin Width；Histogram Scale ▸ Percent；表格 1-Prop z Test 勾 Draw: Shade P Value', '默认宽 2、对齐 0（官方 Q2）；当前刻度灰显；勾 Draw 后结果列 + 新页画阴影分布');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  const cell = async (rr, cc) => {
    for (let k = 0; k < 20; k++) {
      const q = await t.p.read(`(()=>{const e=document.getElementById('cell_${rr}_${cc}');if(!e)return null;const b=e.getBoundingClientRect(),s=e.closest('.scroll'),a=s.getBoundingClientRect(),th=document.querySelector('#sheet thead').getBoundingClientRect(),top=${rr}<0?a.top:th.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.left>=a.left&&b.right<=a.right&&b.top>=top&&b.bottom<=a.bottom,cx:a.left+a.width/2,cy:a.top+a.height/2,dx:b.left<a.left?-1:b.right>a.right?1:0,dy:b.top<top?-1:b.bottom>a.bottom?1:0}})()`);
      if (!q) throw Error('no cell ' + rr + ',' + cc);
      if (q.ok) { await t.at(q.x, q.y); await sleep(60); return; }
      if (t.p.touch) await t.p.drag(q.cx, q.cy, q.cx - q.dx * 80, q.cy - q.dy * 80, 6); else await t.p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: q.cx, y: q.cy, deltaX: q.dx * 100, deltaY: q.dy * 100 });
      await sleep(250);
    }
    throw Error('滑动后仍看不到单元格 ' + rr + ',' + cc);
  };
  const val = (rr, cc) => t.p.read(`document.getElementById('cell_${rr}_${cc}')?.value??null`);
  const col = async cc => { const out = []; for (let k = 0; k < 9; k++) out.push(await val(k, cc)); return out; };
  const dlg = () => t.p.read(`(()=>{const p=document.querySelector('#panel');return {title:document.querySelector('#heading')?.textContent,rows:[...p.querySelectorAll('.dialogRow')].map(r=>{const e=r.querySelector('input,select');return [r.querySelector('span').textContent.trim(),e.tagName==='SELECT'?e.options[e.selectedIndex].textContent:e.value]})}})()`);
  const rowXY = async row => {
    for (let k = 0; k < 12; k++) {
      const q = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]'),b=e.getBoundingClientRect(),box=document.querySelector('#box')||document.querySelector('#panel');let a=box.getBoundingClientRect();const act=document.querySelector('#actions');const bottom=act?Math.min(a.bottom,act.getBoundingClientRect().top):a.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.top>=a.top&&b.bottom<=bottom,cx:a.left+a.width/2,cy:(a.top+bottom)/2}})()`);
      if (q.ok) return [q.x, q.y];
      if (t.p.touch) await t.p.drag(q.cx, q.cy + 60, q.cx, q.cy - 60, 6); else await t.p.wheel(q.cx, q.cy, 120);
    }
    throw Error('滚动后仍看不到第 ' + row + ' 栏');
  };
  const pick = async (row, text) => { await rowXY(row); const b = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]').closest('.combo').querySelector('button').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(120); await t.clickText(new RegExp('^' + text + '$'), '.comboList button'); await sleep(120); };
  const X = [2, 5, 13, 24, 33, 37, 42];
  await cell(-1, 0); await t.press('X enter');
  await cell(0, 0); for (const v of X) await t.press(String(v).split('').join(' ') + ' enter');
  await t.press('ctrl doc'); await sleep(250); await t.clickText(/Add Data & Statistics/); await sleep(400);
  const menu = async (...path) => { await t.press('menu'); for (const re of path) await t.clickText(re); await sleep(250); };
  await menu(/Plot Type/, /Histogram/);
  await t.press('menu'); await t.clickText(/Plot Properties/); await t.clickText(/Histogram Properties/);
  let sub = await t.p.read(`[...document.querySelectorAll('.pop')].at(-1).textContent`); r.check('Histogram Properties ▸ Histogram Scale / Bin Settings（官方 Q1）', /Histogram Scale/.test(sub) && /Bin Settings/.test(sub) && !/Bin Width\.\.\./.test(sub), sub);
  await t.clickText(/Histogram Scale/); const grey = await t.p.read(`[...[...document.querySelectorAll('.pop')].at(-1).querySelectorAll('.item')].map(e=>e.textContent.replace(/^\\s*\\w\\s*/,'').trim()+(e.classList.contains('na')?'×':''))`);
  r.check('当前刻度 Frequency 灰显', JSON.stringify(grey) === JSON.stringify(['Frequency×', 'Percent', 'Density']), JSON.stringify(grey));
  await t.clickText(/Percent/); await sleep(250); await t.p.shot(SHOT('HB-percent'));
  await menu(/Plot Properties/, /Histogram Properties/, /Bin Settings/, /Equal Bin Width/);
  let d = await dlg(); r.check('Equal Bin Width Settings：Width 2、Alignment 0（官方 Q2）', d.title === 'Equal Bin Width Settings' && JSON.stringify(d.rows) === JSON.stringify([['Width:', '2'], ['Alignment:', '0']]), JSON.stringify(d));
  const w0 = await rowXY(0); await t.at(w0[0], w0[1]); await t.press('ctrl del'); await t.press('5'); await t.clickText(/^OK$/, '#actions button, button'); await sleep(250);
  await menu(/Plot Properties/, /Histogram Properties/, /Bin Settings/, /Equal Bin Width/);
  d = await dlg(); r.check('改成宽 5 后再打开仍是 5、0', JSON.stringify(d.rows.map(x => x[1])) === JSON.stringify(['5', '0']), JSON.stringify(d.rows)); await t.press('esc'); await sleep(150);
  await t.p.shot(SHOT('HB-width5'));
  const pages0 = await t.p.read(`document.querySelectorAll('#tabs button').length`);
  await t.clickText(/^1\.1$/, '#tabs button'); await sleep(300); t.keys = null;
  await cell(0, 2);
  await t.press('menu'); await t.clickText(/Statistics/); await t.clickText(/Stat Tests/); await t.clickText(/^[0-9A-Z]\s*1-Prop z Test/); await sleep(200);
  d = await dlg(); r.check('1-Prop z Test 栏位（官方 P15/Q7）', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['P0:', 'Successes, x:', 'n:', 'Alternate Hyp:', '1st Result Column:', 'Draw:']) && d.rows[4][1] === 'd[]', JSON.stringify(d.rows));
  for (const [row, v] of [[0, '. 5'], [1, '3 0'], [2, '5 0']]) { const q = await rowXY(row); await t.at(q[0], q[1]); await t.press(v); }
  const bx = await rowXY(5); await t.at(bx[0], bx[1]); await sleep(100);
  r.check('点一下勾上 Shade P Value', await t.p.read(`document.querySelector('#panel [data-row="5"]').checked`));
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(400);
  const pages1 = await t.p.read(`document.querySelectorAll('#tabs button').length`), lab = await t.p.read(`document.querySelector('#chart')?document.querySelector('#cover').hidden:false`);
  r.check('勾 Draw 后多一页数据与统计（官方是分屏）', pages1 === pages0 + 1 && lab, `${pages0} → ${pages1}`);
  await t.p.shot(SHOT('HB-draw'));
  await t.clickText(/^1\.1$/, '#tabs button'); await sleep(300);
  const D = await col(3), E = await col(4);
  r.check('结果列（官方 Q5）', JSON.stringify(D.slice(0, 6)) === JSON.stringify(['Title', 'Alternate Hyp', 'z', 'PVal', 'p̂', 'n']) && E[2] === '1.41421' && E[3] === '0.157299', JSON.stringify(D.slice(0, 6)) + ' ' + JSON.stringify(E.slice(0, 6)));
  return r.done(true, '截图 HB-percent、HB-width5、HB-draw');
};
tests['X6'] = async t => {
  const r = rec('χ² GOF（Draw）与 ANOVA', '表格 x、y 两列 → C1 → menu → Statistics → Stat Tests → χ² GOF：Observed ▸ x、Expected ▸ y、df 6、勾 Draw → OK；F1 → menu → Statistics → Stat Tests → C（ANOVA）：Data、2 组 → List ▸ x、y → OK', '栏位、结果行与数值同官方第六轮实测（RX、RA）；勾 Draw 多一页 χ² 分布');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  const cell = async (rr, cc) => {
    for (let k = 0; k < 20; k++) {
      const q = await t.p.read(`(()=>{const e=document.getElementById('cell_${rr}_${cc}');if(!e)return null;const b=e.getBoundingClientRect(),s=e.closest('.scroll'),a=s.getBoundingClientRect(),th=document.querySelector('#sheet thead').getBoundingClientRect(),top=${rr}<0?a.top:th.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.left>=a.left&&b.right<=a.right&&b.top>=top&&b.bottom<=a.bottom,cx:a.left+a.width/2,cy:a.top+a.height/2,dx:b.left<a.left?-1:b.right>a.right?1:0,dy:b.top<top?-1:b.bottom>a.bottom?1:0}})()`);
      if (!q) throw Error('no cell ' + rr + ',' + cc);
      if (q.ok) { await t.at(q.x, q.y); await sleep(60); return; }
      if (t.p.touch) await t.p.drag(q.cx, q.cy, q.cx - q.dx * 80, q.cy - q.dy * 80, 6); else await t.p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: q.cx, y: q.cy, deltaX: q.dx * 100, deltaY: q.dy * 100 });
      await sleep(250);
    }
    throw Error('滑动后仍看不到单元格 ' + rr + ',' + cc);
  };
  const val = (rr, cc) => t.p.read(`document.getElementById('cell_${rr}_${cc}')?.value??null`);
  const col = async cc => { const out = []; for (let k = 0; k < 9; k++) out.push(await val(k, cc)); return out; };
  const dlg = () => t.p.read(`(()=>{const p=document.querySelector('#panel');return {title:document.querySelector('#heading')?.textContent,rows:[...p.querySelectorAll('.dialogRow')].map(r=>{const e=r.querySelector('input,select');return [r.querySelector('span').textContent.trim(),e.tagName==='SELECT'?e.options[e.selectedIndex].textContent:e.value]})}})()`);
  const rowXY = async row => {
    for (let k = 0; k < 12; k++) {
      const q = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]'),b=e.getBoundingClientRect(),box=document.querySelector('#box')||document.querySelector('#panel');let a=box.getBoundingClientRect();const act=document.querySelector('#actions');const bottom=act?Math.min(a.bottom,act.getBoundingClientRect().top):a.bottom;return {x:b.left+b.width/2,y:b.top+b.height/2,ok:b.top>=a.top&&b.bottom<=bottom,cx:a.left+a.width/2,cy:(a.top+bottom)/2}})()`);
      if (q.ok) return [q.x, q.y];
      if (t.p.touch) await t.p.drag(q.cx, q.cy + 60, q.cx, q.cy - 60, 6); else await t.p.wheel(q.cx, q.cy, 120);
    }
    throw Error('滚动后仍看不到第 ' + row + ' 栏');
  };
  const pick = async (row, text) => { await rowXY(row); const b = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]').closest('.combo').querySelector('button').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(120); await t.clickText(new RegExp('^' + text + '$'), '.comboList button'); await sleep(120); };
  const X = [2, 5, 13, 24, 33, 37, 42], Y = [12, 16, 30, 59, 76, 79, 82];
  await cell(-1, 0); await t.press('X enter'); await cell(0, 0); for (const v of X) await t.press(String(v).split('').join(' ') + ' enter');
  await cell(-1, 1); await t.press('Y enter'); await cell(0, 1); for (const v of Y) await t.press(String(v).split('').join(' ') + ' enter');
  const pages0 = await t.p.read(`document.querySelectorAll('#tabs button').length`);
  await cell(0, 2);
  await t.press('menu'); await t.clickText(/Statistics/);
  { const mi = await t.p.read(`(()=>{const i=[...document.querySelectorAll('.pop .item i')].at(-1),r=i.getBoundingClientRect(),f=parseFloat(getComputedStyle(i.parentNode).fontSize);return {w:r.width,h:r.height,f}})()`); r.check('子菜单箭头是小实心三角（高约为大写字母的 0.6，不超过半个字号；官方 W73）', mi.h > 0 && mi.h <= mi.f * 0.5 && mi.w <= mi.h, JSON.stringify(mi)); }
  await t.clickText(/Stat Tests/); await t.clickText(/^[0-9A-Z]\s*χ² GOF/); await sleep(200);
  let d = await dlg(); r.check('χ² GOF 栏位（官方 W82）', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['Observed List:', 'Expected List:', 'Deg of Freedom, df:', '1st Result Column:', 'Draw:']) && d.rows[3][1] === 'd[]', JSON.stringify(d.rows));
  const look = await t.p.read(`(()=>{const b=document.querySelector('#panel .comboBtn'),r=b.getBoundingClientRect(),c=getComputedStyle(b),k=getComputedStyle(b.parentNode);return {w:r.width,h:r.height,bg:c.backgroundImage.includes('svg'),sep:c.borderLeftStyle==='solid'&&c.borderLeftWidth==='1px',box:k.borderTopStyle==='solid'&&k.borderTopWidth==='1px',txt:c.color}})()`);
  r.check('下拉栏位右侧是正方形小三角格、与输入框共用一圈细框（官方 W75，用户要求按官网设计）', Math.abs(look.w - look.h) < 3 && look.bg && look.sep && look.box && /rgba\(0, 0, 0, 0\)|transparent/.test(look.txt), JSON.stringify(look));
  await pick(0, "'x"); await pick(1, "'y"); { const q = await rowXY(2); await t.at(q[0], q[1]); await t.press('6'); }
  { const q = await rowXY(4); await t.at(q[0], q[1]); await sleep(100); }
  r.check('点一下勾上 Shade P Value', await t.p.read(`document.querySelector('#panel [data-row="4"]').checked`));
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(400);
  const pages1 = await t.p.read(`document.querySelectorAll('#tabs button').length`);
  r.check('勾 Draw 后多一页（χ² 分布）', pages1 === pages0 + 1 && await t.p.read(`!!document.querySelector('#chart')`), `${pages0} → ${pages1}`);
  await t.p.shot(SHOT('X6-draw'));
  await t.clickText(/^1\.1$/, '#tabs button'); await sleep(300); t.keys = null;
  let D = await col(3), E = await col(4);
  r.check('χ² GOF 结果列（官方 RX）', JSON.stringify(D.slice(0, 5)) === JSON.stringify(['Title', 'χ²', 'PVal', 'df', 'CompList']) && E[1] === '112.462' && /^6\.21619E-22$/.test(E[2]) && E[3] === '6.', JSON.stringify(D.slice(0, 5)) + ' ' + JSON.stringify(E.slice(0, 5)));
  await cell(0, 5);
  await t.press('menu'); await t.clickText(/Statistics/); await t.clickText(/Stat Tests/); /* 菜单 13 项，ANOVA 在小窗口里排到屏幕外：像官方一样按 C 键选第 C 项 */ await t.press('C'); await sleep(200);
  { const sl = await t.p.read(`(()=>{const e=document.querySelector('#panel select'),c=getComputedStyle(e);return {app:c.appearance,bg:c.backgroundImage.includes('svg')}})()`); r.check('选择栏也是同样的三角格，不用浏览器自带箭头（官方 W62）', sl.app === 'none' && sl.bg, JSON.stringify(sl)); }
  d = await dlg(); r.check('ANOVA 先问 Data Input Method、Number of Groups（官方 W89）', JSON.stringify(d.rows) === JSON.stringify([['Data Input Method:', 'Data'], ['Number of Groups:', '2']]), JSON.stringify(d.rows));
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(250);
  d = await dlg(); r.check('ANOVA 栏位（官方 W90）', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['List 1:', 'List 2:', '1st Result Column:']) && d.rows[2][1] === 'g[]', JSON.stringify(d.rows));
  await pick(0, "'x"); await pick(1, "'y"); await t.clickText(/^OK$/, '#actions button, button'); await sleep(300);
  const G = await col(6), H = await col(7);
  r.check('ANOVA 结果列（官方 RA）', JSON.stringify(G.slice(0, 9)) === JSON.stringify(['Title', 'F', 'PVal', 'df', 'SS', 'MS', 'dfError', 'SSError', 'MSError']) && H[1] === '4.70693' && H[3] === '1.' && H[7] === '7139.14', JSON.stringify(G.slice(0, 9)) + ' ' + JSON.stringify(H.slice(0, 9)));
  await t.p.shot(SHOT('X6-anova'));
  return r.done(true, '截图 X6-draw、X6-anova');
};
tests['CF'] = async t => {
  const r = rec('计算器-分数与历史选中', '便签本计算：2 6 2 ÷ 5 enter；ctrl (-) ÷ 3 0 0；esc；ctrl ÷ 2 6 2 ↓ 3 0 0 →；esc；↑ ↑ enter', '同官方 Scratchpad 实测（F4–F10、G0–G12，用户手机反馈）：÷ 一行显示 ans/300；模板分母末尾的光标在分母里，→ 后到分数右边；↑ 先选答案再选式子，enter 贴进输入行不计算');
  await newPage(t, 'A');
  await t.press('2 6 2 ÷ 5 enter'); await sleep(200);
  const n0 = await t.p.read(`document.querySelectorAll('#history .hist').length`);
  await t.press('ctrl (-) ÷ 3 0 0'); await sleep(150);
  let f = await t.field(); r.check('÷ 在输入行一行显示（官方 Ans/300）', f.value === 'ans/300' && f.vis === 'ans/300' && f.a === 7, JSON.stringify([f.value, f.vis, f.a]));
  let pr = await t.probe(); r.check('末尾按 + 落在光标处', pr.ok, pr.why);
  await t.press('esc'); await t.press('ctrl ÷ 2 6 2 down 3 0 0'); await sleep(150);
  f = await t.field(); const h1 = f.caret && f.caret.b - f.caret.t;
  r.check('分数模板：光标在分母 300 右边、仍在分母里（官方 F8）', f.value === '(262)/(300)' && f.a === 10 && f.vis === '(262)/(300)', JSON.stringify([f.value, f.vis, f.a]));
  pr = await t.probe(); r.check('分母末尾按 + 落进分母', pr.ok, pr.why);
  await t.press('right'); await sleep(120); f = await t.field(); const h2 = f.caret && f.caret.b - f.caret.t;
  r.check('再按 → 到整个分数右边，光标跨分子分母（官方 F9 红色高光标）', f.a === 11 && h2 > h1 * 1.5, JSON.stringify([f.a, h1, h2]));
  pr = await t.probe(); r.check('分数右边按 + 落在分数后面', pr.ok, pr.why);
  await t.press('esc'); await t.press('up'); await sleep(120);
  const sel = () => t.p.read(`(()=>{const x=document.querySelector('#history .histSel');if(!x)return '-';const b=x.closest('.hist'),r=x.getBoundingClientRect(),q=b.getBoundingClientRect();return (x.classList.contains('answer')?'A':'E')+[...document.querySelectorAll('#history .hist')].indexOf(b)+(r.width<q.width*0.6?'':'(wide)')})()`);
  let s1 = await sel(); f = await t.field();
  r.check('↑ 先选中最后一条的答案，输入行光标隐藏（官方 G1）', s1 === 'A0' && f.value === '' && !(await t.p.read(`getComputedStyle(document.querySelector('#expr').closest('.mathshell').querySelector('.caret')).visibility!=='hidden'`)), s1);
  await t.press('up'); await sleep(120); const s2 = await sel(); r.check('再 ↑ 选中这一条的式子（只涂式子文字，官方 G2）', s2 === 'E0', s2);
  await t.press('enter'); await sleep(150); f = await t.field(); const n1 = await t.p.read(`document.querySelectorAll('#history .hist').length`);
  r.check('enter 把式子贴进输入行，不计算（官方 G4）', f.value === '262/5' && n1 === n0 && (await sel()) === '-', JSON.stringify([f.value, n0, n1]));
  await t.p.shot(SHOT('CF'));
  return r.done(true, `ans/300 一行；模板光标 10→11（高 ${Math.round(h1)}→${Math.round(h2)}）；↑ ${s1} → ${s2} → enter 贴入 262/5`);
};
tests['IX'] = async t => {
  const r = rec('定积分-指数后面一站', '计算：templates → 定积分 → tab tab → 4 eˣ (-) ctrl ÷ T ↓ 3 → → →', '用户反馈（12-20 截图）：出了指数先停在被积式基线（指数后、d 前），再 → 才到 d 后面的格子；每一站光标处即落字处');
  await newPage(t, 'A'); await palette(t, 'templates', 21);
  await t.press('tab tab 4 eˣ (-) ctrl ÷ T down 3 right'); await sleep(120);
  const f1 = await t.field(), v = f1.value, close = v.indexOf(')),') + 1;
  r.check('被积式里打好 4e^(−t/3)，光标在指数里分数后面', v === 'integral(4e^(-(t)/(3)),,,)' && depth(v, f1.a) === 1 && f1.a === close, JSON.stringify([v, f1.a]));
  await t.press('right'); await sleep(120); const f2 = await t.field();
  r.check('再 → 退出指数、仍在被积式（指数后、d 前）', depth(v, f2.a) === 0 && f2.a === close + 1, '@' + f2.a);
  let pr = await t.probe(); r.check('这一站按 + 落在光标处', pr.ok, pr.why);
  await t.press('right'); await sleep(120); const f3 = await t.field();
  r.check('再 → 才进 d 后面的格子', f3.a === close + 2, '@' + f3.a);
  r.check('两站光标画在不同地方（指数后的在 d 左边）', f2.caret && f3.caret && f2.caret.l < f3.caret.l - 10, JSON.stringify([f2.caret?.l, f3.caret?.l]));
  pr = await t.probe(); r.check('d 后面的格子按 + 落在光标处', pr.ok, pr.why);
  await t.p.shot(SHOT('IX'));
  return r.done(true, `@${f1.a} → @${f2.a}（x ${Math.round(f2.caret?.l)}）→ @${f3.a}（x ${Math.round(f3.caret?.l)}）`);
};
/* 图像页拖动（官方 Scratchpad 实测 S35–S40）：抛物线抓臂伸缩、抓顶点平移成顶点式；直线抓中段平移、抓末端绕 y 截距转；式子标签可拖；拖空白处平移 */
tests['GD'] = async t => {
  const r = rec('图像-拖动函数与标签', '图像页：X x² enter → 拖臂 (2,4)→(2,2) → 拖顶点 (0,0)→(1,1) → 拖标签 → 拖空白处；X enter → 拖直线中段 ↑2 → 拖直线末端', '同官方：0.5·x²；0.5·(x−1)²+1；标签跟手；窗口平移；x+2；斜率变、截距 2 不变');
  await newPage(t, 'B'); await t.press('X x² enter'); await sleep(250);
  const lab = async f => (await labels(t.p)).labels.find(o => o.f === f && !o.hidden);
  let w = await win(t.p), a = toScreen(w, 2, 4), b = toScreen(w, 2, 2);
  await t.p.drag(a[0], a[1], b[0], b[1], 10); await sleep(200); let L1 = await lab(0);
  r.check('抓臂往下拖：只改开口，0.5·x²', norm(L1?.vis) === 'f1(x)=0.5\\cdot{x}^{2}' || norm(L1?.vis) === norm('f1(x)=0.5⋅x^{2}'), L1?.vis);
  w = await win(t.p); a = toScreen(w, 0, 0); b = toScreen(w, 1, 1);
  await t.p.drag(a[0], a[1], b[0], b[1], 10); await sleep(200); L1 = await lab(0);
  r.check('抓顶点拖：平移成顶点式 0.5·(x−1)²+1', /0\.5.*\(x[-−]1\).*\^\{2\}\+1$/.test(norm(L1?.vis)), L1?.vis);
  const l0 = await lab(0); await t.p.drag(l0.l + 20, (l0.t + l0.b) / 2, l0.l - 160, (l0.t + l0.b) / 2 + 110, 10); await sleep(200); const l1 = await lab(0);
  r.check('拖式子标签：标签跟手移动，式子不变', l1 && Math.abs(l1.l - (l0.l - 180)) < 12 && Math.abs(l1.t - (l0.t + 110)) < 12 && l1.vis === l0.vis, JSON.stringify([l0 && [l0.l, l0.t], l1 && [l1.l, l1.t]]));
  w = await win(t.p); { const px = w.l + (w.r - w.l) * .1, py = w.t - (w.t - w.b) * .15; a = toScreen(w, px, py); b = toScreen(w, px + 2, py); } await t.p.drag(a[0], a[1], b[0], b[1], 10); await sleep(200); const w2 = await win(t.p);
  r.check('拖空白处：整个坐标系平移', Math.abs((w2.l - w.l) + 2) < .3 && Math.abs(w2.r - w.r + 2) < .3, JSON.stringify([w.l, w2.l]));
  await t.press('X enter'); await sleep(250); w = await win(t.p);
  const lo0 = Math.max(w.l, w.b), hi0 = Math.min(w.r, w.t), xm = lo0 + (hi0 - lo0) * .4; a = toScreen(w, xm, xm); b = toScreen(w, xm, xm + 2);
  await t.p.drag(a[0], a[1], b[0], b[1], 10); await sleep(200); let L2 = await lab(1);
  r.check('抓直线中段往上拖 2：x+2', norm(L2?.vis) === 'f2(x)=x+2', L2?.vis);
  w = await win(t.p); const hi = Math.min(w.r, w.t - 2), lo = Math.max(w.l, w.b - 2), xe = hi - (hi - lo) * .08; a = toScreen(w, xe, xe + 2); b = toScreen(w, xe, xe);
  await t.p.drag(a[0], a[1], b[0], b[1], 10); await sleep(200); L2 = await lab(1);
  const m = norm(L2?.vis).match(/^f2\(x\)=([\d.]+)(?:\\cdot|⋅)x\+2$/);
  r.check('抓直线末端往下拖：绕 y 截距转动，斜率 0<k<1、截距仍是 2', m && +m[1] > 0 && +m[1] < 1, L2?.vis);
  await t.p.shot(SHOT('GD'));
  return r.done(true, `${norm(L1?.vis)}；${norm(L2?.vis)}`);
};
/* 定义域端点（用户 12-21 截图）：f1=4.3·sin(√(3x+5)) 从 (−5/3,0) 起笔；f2=d/dx(f1) 冲到窗口顶边 */
tests['EP'] = async t => {
  if (t.p.touch) return rec('定义域端点', '键盘输入', '').skip('手机尺寸不测实体键盘输入');
  const r = rec('图像-定义域端点', '图像页键盘输入 4.3*sin(sqrt(3x+5)) enter，diff(f1(x),x) enter', 'f1 贴着 x 轴从 x=−5/3 起笔，f2 一直画到窗口顶边，不在半空断开');
  await newPage(t, 'B'); await t.p.type('4.3*sin(sqrt(3x+5))'); await t.p.key('Enter'); await sleep(200); await t.p.type('diff(f1(x),x)'); await t.p.key('Enter'); await sleep(350);
  const px = await t.p.read(`(()=>{const c=document.querySelector('#plane'),g=c.getContext('2d'),k=c.width/G.W,ex=G.X(-5/3),y0=G.Y(0);
    const pix=(x,y)=>g.getImageData(Math.round(x*k),Math.round(y*k),1,1).data,blue=d=>d[2]>140&&d[0]<120,red=d=>d[0]>150&&d[1]<110&&d[2]<130;
    let nearAxis=false;for(let dx=-1;dx<=3;dx++)for(let dy=-4;dy<=1;dy++)if(blue(pix(ex+dx,y0+dy)))nearAxis=true;
    let topRed=false;for(let dx=0;dx<=25;dx++)for(let y=0;y<=4;y++)if(red(pix(ex+dx,y)))topRed=true;
    let gap=false;for(let dy=-14;dy<=-6;dy++){let any=false;for(let dx=0;dx<=8;dx++)if(blue(pix(ex+dx,y0+dy)))any=true;if(!any)gap=true}
    return {nearAxis,topRed,gap}})()`);
  r.check('f1 在 x=−5/3 处贴着 x 轴起笔', px.nearAxis, JSON.stringify(px));
  r.check('f1 从起点往上连续（起点附近没有空隙）', !px.gap, JSON.stringify(px));
  r.check('f2 在端点右侧一直画到窗口顶边', px.topRed, JSON.stringify(px));
  await t.p.shot(SHOT('EP'));
  return r.done(true, JSON.stringify(px));
};
/* 电脑键盘打带函数名的括号（检查 Antigravity 版时发现：sqrt( 的右括号连带闭合外层，第二个 ")" 变成多余的） */
tests['KP'] = async t => {
  if (t.p.touch) return rec('键盘括号', '键盘输入', '').skip('手机尺寸不测实体键盘');
  const r = rec('键盘-函数括号', '计算器键盘打 sqrt(3x+5)+1；4.3*sin(sqrt(3*2+5)) enter；(x^2)+1', '括号一一配对，不多出右括号，回车能算');
  await newPage(t, 'A'); await t.p.type('sqrt(3x+5)+1'); let f = await t.field();
  r.check('sqrt(3x+5)+1 原样，不多右括号', f.value === 'sqrt(3x+5)+1' && f.a === 12, `${f.value} @${f.a}`);
  await t.p.key('Escape'); await t.clear(); await t.p.type('4.3*sin(sqrt(3*2+5))'); f = await t.field();
  r.check('4.3*sin(sqrt(3*2+5)) 原样', f.value === '4.3*sin(sqrt(3*2+5))', f.value);
  const n0 = await t.p.read(`document.querySelectorAll('#history .hist').length`); await t.p.key('Enter'); await sleep(200);
  const n1 = await t.p.read(`document.querySelectorAll('#history .hist').length`); r.check('回车后进入历史（式子有效）', n1 === n0 + 1, `${n0}→${n1}`);
  await t.p.type('(x^2)+1'); f = await t.field(); r.check('(x^2)+1：指数里打的 ) 闭合外层括号', f.value === '(x^(2))+1', f.value);
  return r.done(true, f.value);
};
tests['SY'] = async t => {
  const r = rec('π▸ 符号小面板', '便签本计算：5 1 5 6 ← π▸ → → enter；menu → Probability → Distributions → Normal Cdf：π▸ ↓ esc；点 Lower Bound 的 ▸', '同官方实测（H1–H9，用户截图）：光标下方弹出 2 行 5 列 π i ∞ e θ / ° r g ′，不占满屏幕；方向键移动，enter 插到光标处，esc 只关面板；空变量列表是空白框');
  await newPage(t, 'A');
  const pop = () => t.p.read(`(()=>{const b=document.querySelector('.symPop');if(!b)return null;const r=b.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,on:b.querySelector('.on')?.textContent,cells:[...b.querySelectorAll('button')].map(c=>c.textContent).join(' '),W:innerWidth,cover:!document.querySelector('#cover').hidden}})()`);
  await t.press('5 1 5 6 left π'); await sleep(150);
  let f = await t.field(), q = await pop();
  r.check('计算器：π▸ 弹出小面板，格子同官方', q && q.cells === "π i ∞ e θ ° r g '" && q.on === 'π', JSON.stringify(q));
  r.check('面板贴在光标下方、不是全屏（官方 H8）', q && !q.cover && q.w < q.W * 0.6 && Math.abs(q.l - f.caret.l) < 40 && q.t >= f.caret.b - 4 && q.t - f.caret.b < 40, JSON.stringify([q, f.caret]));
  await t.press('right right'); q = await pop(); r.check('→ → 高亮移到 ∞', q?.on === '∞', q?.on);
  await t.press('enter'); await sleep(120); f = await t.field(); q = await pop();
  r.check('enter 把 ∞ 插到光标处并关闭面板（官方 H3）', !q && f.value === '515∞6' && f.a === 4, JSON.stringify([f.value, f.a, q]));
  await t.press('menu'); await t.clickText(/Probability/); await t.clickText(/Distributions/); await t.clickText(/Normal Cdf/); await sleep(250);
  await t.press('π'); await sleep(150); q = await pop();
  r.check('对话框栏位里 π▸ 也是小面板，对话框仍在（官方 H6）', q && q.cover && q.w < q.W * 0.6 && q.on === 'π', JSON.stringify(q));
  await t.p.shot(SHOT('SY'));
  await t.press('down'); q = await pop(); r.check('↓ 移到下一行 °', q?.on === '°', q?.on);
  await t.press('esc'); q = await pop(); const open = await t.p.read(`!document.querySelector('#cover').hidden&&!!document.querySelector('#panel .dialogRow')`);
  r.check('esc 只关面板', !q && open, JSON.stringify([q, open]));
  const b = await t.p.read(`(()=>{const e=document.querySelector('#panel .comboBtn').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(200);
  const em = await t.p.read(`(()=>{const e=document.querySelector('#panel .comboList');if(!e)return null;const x=e.querySelector('.comboEmpty');return {n:e.querySelectorAll('button').length,txt:x?getComputedStyle(x).textIndent:'-',h:e.getBoundingClientRect().height}})()`);
  r.check('Lower Bound 的 ▸：没有变量时是空白框，不显示文字（官方 H4）', em && em.n === 0 && /^-/.test(em.txt) && em.h > 8, JSON.stringify(em));
  await t.press('esc'); await t.press('esc');
  return r.done(true, '计算器与对话框的 π▸ 小面板；空变量列表为空白框');
};
tests['SC'] = async t => {
  const r = rec('表格-右键/长按菜单与填充', '表格 A1 5、A2 =a1+1 → 在 A2 上右键（手机长按）→ 6 Fill → 点 A5；再在 B1（空格）、行号 3 上右键', '同官方（K1–K12、用户截图）：表头“A x”两行；单元格菜单 11 项与灰显；Fill 后单击目标格立即填成 6、7、8、9；行号菜单 Resize Row/Insert Row/Delete Row');
  await fresh(t.p, URL_); t.keys = null;
  const onHome = await t.p.read(`!!document.querySelector('.homeGrid button')?.offsetParent`); if (!onHome) await t.press('home');
  await t.press('1'); await sleep(250); await t.clickText(/Add Lists & Spreadsheet/); await sleep(300); t.keys = null;
  const xy = sel => t.p.read(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'nearest',inline:'nearest'});const b=e.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`);
  const tap = async sel => { const b = await xy(sel); await t.at(b[0], b[1]); await sleep(120); };
  const ctx = async sel => { const b = await xy(sel); await sleep(80);
    if (t.p.touch) { await t.p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b[0], y: b[1], id: 1 }] }); await sleep(750); await t.p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { await t.p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b[0], y: b[1], button: 'right', clickCount: 1 }); await t.p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b[0], y: b[1], button: 'right', clickCount: 1 }); }
    await sleep(250); return t.p.read(`(()=>{const p=[...document.querySelectorAll('.pop')].at(-1);return p?[...p.querySelectorAll('.item')].map(e=>e.textContent.replace(/^\\s*\\w/,'').replace(/▶$/,'▸').trim()+(e.classList.contains('na')?'×':'')).join(' / '):null})()`); };
  const head = await t.p.read(`(()=>{const rows=[...document.querySelectorAll('#sheet thead tr')];return {n:rows.length,first:rows[0]?.cells[1]?.textContent.trim(),letter:rows[0]?.querySelector('.colLetter')?.textContent,eq:rows[1]?.cells[0]?.textContent.trim()}})()`);
  r.check('表头两行：第一行格子里是列字母（官方“A x”），第二行行头是 =', head.n === 2 && head.letter === 'A' && head.eq === '=', JSON.stringify(head));
  await tap('#cell_0_0'); await t.press('5 enter'); await tap('#cell_1_0'); await t.press('= A 1 + 1 enter'); await sleep(150);
  let m = await ctx('#cell_1_0');
  r.check('A2 上' + (t.p.touch ? '长按' : '右键') + '：官方单元格菜单（K2）', m === 'Cut / Copy / Paste / Insert Cell / Delete Cell / Fill / Variables▸ / Resize▸ / Summary Plot / Quick Graph× / Color▸', m);
  await t.clickText(/^6\s*Fill$/, '.pop button'); await sleep(200); await tap('#cell_4_0'); await sleep(300);
  const A = await t.p.read(`[0,1,2,3,4].map(r=>document.getElementById('cell_'+r+'_0').value)`);
  r.check('Fill 后单击 A5 立即填好（官方 K4：6、7、8、9）', JSON.stringify(A.slice(2)) === JSON.stringify(['7', '8', '9']), JSON.stringify(A));
  m = await ctx('#cell_0_1'); r.check('空格 B1：Cut、Copy 灰（官方 K12）', /^Cut× \/ Copy× \/ Paste \/ Insert Cell/.test(m || ''), m); await t.press('esc');
  m = await ctx('#sheet tbody tr:nth-child(3) th.rowNumber'); r.check('行号 3：行菜单（官方 K9）', m === 'Cut× / Copy× / Paste× / Resize Row / Insert Row / Delete Row / Color▸', m); await t.press('esc');
  await t.p.shot(SHOT('SC'));
  return r.done(true, `A = ${A.join(',')}`);
};
tests['CX'] = async t => {
  const r = rec('计算器-右键/长按菜单', '便签本计算 2 + 3 enter，7 × 8 enter → 在第一条答案上右键（手机长按）→ 5 Delete；在输入行上右键', '同官方（C1–C5）：答案菜单 Math Actions ▸、Show Warning Info...、Clear History、Copy、Delete；Delete 删掉这一条；输入行菜单以 Clear History 开头');
  await newPage(t, 'A'); await t.press('2 + 3 enter 7 × 8 enter'); await sleep(200);
  const ctx = async sel => { const b = await t.p.read(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const b=e.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`);
    if (t.p.touch) { await t.p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b[0], y: b[1], id: 1 }] }); await sleep(750); await t.p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { await t.p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b[0], y: b[1], button: 'right', clickCount: 1 }); await t.p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b[0], y: b[1], button: 'right', clickCount: 1 }); }
    await sleep(250); return t.p.read(`(()=>{const p=[...document.querySelectorAll('.pop')].at(-1);return p?[...p.querySelectorAll('.item')].map(e=>e.textContent.replace(/^\\s*\\w/,'').replace(/▶$/,'▸').trim()+(e.classList.contains('na')?'×':'')).join(' / '):null})()`); };
  let m = await ctx('#history .hist .answer');
  r.check('答案上' + (t.p.touch ? '长按' : '右键') + '：官方答案菜单（C3）', m === 'Math Actions▸ / Show Warning Info...× / Clear History / Copy / Delete', m);
  await t.clickText(/^5\s*Delete$/, '.pop button'); await sleep(200);
  const n = await t.p.read(`document.querySelectorAll('#history .hist').length`);
  r.check('Delete 删掉第一条，剩 7·8', n === 1, n);
  m = await ctx('#expr'); r.check('输入行菜单（官方 C1）', /^Clear History \/ Cut× \/ Copy× \/ Paste \/ Delete× \/ Select Variable▸/.test(m || ''), m); await t.press('esc');
  return r.done(true, `剩 ${n} 条`);
};
tests['STc'] = async t => {
  const r = rec('统计-计算器', 'Calculate → menu → Statistics → Stat Calculations → Two-Variable Statistics（X、Y 用 {…} 列表）→ OK', '官方实测：X、Y 默认空白，OK 后直接执行 TwoVar xs,ys,1: stat.results，历史里留下标题加 25 项的两列矩阵');
  await newPage(t, 'A');
  await t.p.type('xs:={2,5,13,24,33,37,42}'); await t.p.key('Enter'); await t.p.type('ys:={10,16,30,59,76,79,82}'); await t.p.key('Enter');
  await t.press('menu'); await t.clickText(/Statistics/); await t.clickText(/Stat Calculations/); await t.clickText(/Two-Variable Statistics/); await sleep(200);
  const inputs = await t.p.read(`[...document.querySelectorAll('#panel [data-row]')].map(e=>{const q=e.getBoundingClientRect();return [q.left+q.width/2,q.top+q.height/2]})`);
  for (const [k, txt] of [[0, 'xs'], [1, 'ys']]) { await t.p.click(inputs[k][0], inputs[k][1]); await t.p.key('Backspace'); for (let z = 0; z < 6; z++) await t.p.key('Backspace'); await t.p.type(txt); }
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(200);
  const f = await t.field(); r.check('OK 后输入行清空（直接执行，不需再按 enter）', f.value === '', f.value);
  const cmd = await t.p.read(`[...document.querySelectorAll('#history .hist')].at(-1)?.textContent.split('\\\\displaystyle')[0].trim()`);
  r.check('历史里的命令', /^TwoVar\s?xs,ys,1:\s?stat\.results$/.test(cmd || ''), cmd);
  const rows = await t.p.read(`[...document.querySelectorAll('.answer')].at(-1)?[...[...document.querySelectorAll('.answer')].at(-1).querySelectorAll('.statOut tr')].map(tr=>tr.children[0].textContent.trim()):[]`);
  r.check('结果矩阵 26 行（标题 + 25 项）', rows.length === 26 && rows[0] === '"Title"' && rows[25] === '"SSY := Σ(y-ȳ)²"', JSON.stringify(rows));
  r.check('没有弹出结果窗', !(await t.p.read(`!document.querySelector('#cover').hidden`)));
  return r.done(true, rows.length + ' 行');
};

/* 六、数值表交叉验证 */
tests['T6'] = async t => { const r = rec('六', '键入 7 个函数 → enter → 菜单 Table → Split-screen Table，看 x=2', '5, 8, 8388608, 0.25, 16, 32, 5/3'); await newPage(t, 'B');
  const fs_ = [['X x² + 1', 5], ['X ^ 2 + 1', 8], ['X ^ 2 3', 8388608], ['X ^ (-) 2', 0.25], ['X ^ X x²', 16], ['X ^ 2 X + 1', 32], ['( X x² + 1 ) ÷ ( X + 1 )', 5 / 3]];
  for (const [k] of fs_) await t.press(k + ' enter');
  await openTable(t); const tb = await table(t.p), row = rowAt(tb, 2);
  const got = fs_.map(([k, want], i) => { const s = row?.[i + 1] ?? '?', v = Number(String(s).replace('ᴇ', 'e').replace('E', 'e').replace('−', '-')); const ok = Math.abs(v - want) <= 1e-5 * Math.abs(want); r.check(`f${i + 1} [${k}] x=2`, ok, `表中 ${s}，应为 ${want}`); return s; });
  const L = await labels(t.p); await t.p.shot(SHOT('T6'));
  return r.done(true, `表头 ${tb?.h.join(' ')}；x=2 → ${got.join(' , ')}`); };

/* 三、标签排版：每批几条，标签的显示必须和输入行的显示一致，并且不出画布、不互相重叠 */
tests['T3'] = async t => {
  const items = [['X x²', 'x^{2}'], ['X ^ 3', 'x^{3}'], ['X ^ 4', 'x^{4}'], ['X ^ 1 0', 'x^{10}'], ['X ^ 2 3', 'x^{23}'], ['X ^ (-) 2', 'x^{-2}'], ['X ^ 1 ÷ 2', 'x^{(1)/(2)}'], ['X ^ 2 X + 1', 'x^{2x+1}'],
    ['X ^ X x²', 'x^{x^{2}}'], ['eˣ X x²', 'e^{x^{2}}'], ['@trig:0 X right x²', 'sin(x)^{2}'], ['@tpl:2 X + 1', '√(x+1)'], ['( X x² + 1 ) ÷ ( X + 1 )', '(x^{2}+1)/(x+1)'], ['@tpl:5 2 right X', 'log_{2}(x)'], ['@tpl:10 X − 3', '|x-3|']];
  for (let b = 0; b < items.length; b += 3) {
    const batch = items.slice(b, b + 3), r = rec('三-' + (b / 3 + 1), batch.map(i => i[0]).join('；'), batch.map(i => i[1]).join('；')); await newPage(t, 'B');
    const typedVis = [];
    for (const [k] of batch) { for (const part of k.split(/(@\w+:\d+)/).filter(s => s.trim())) { const m = part.match(/@(\w+):(\d+)/); if (m) await palette(t, m[1] === 'tpl' ? 'templates' : 'trig', +m[2]); else await t.press(part.trim()); } typedVis.push((await t.field()).vis); await t.press('enter'); }
    const L = await labels(t.p), shown = L.labels.filter(l => !l.hidden);
    batch.forEach(([k, want], i) => { const l = L.labels.find(o => o.f === i); r.check(`f${i + 1} 输入行显示`, norm(typedVis[i]) === norm(want), typedVis[i]);
      r.check(`f${i + 1} 标签显示`, l && !l.hidden && norm(l.vis) === norm(`f${i + 1}(x)=` + want), l ? (l.hidden ? '没有位置显示（隐藏）' : l.vis) : '无标签');
      if (l && !l.hidden) r.check(`f${i + 1} 标签在画布内`, l.l >= L.canvas.l - 1 && l.r <= L.canvas.r + 1 && l.t >= L.canvas.t - 1 && l.b <= L.canvas.b + 1, [l.l, l.t, l.r, l.b].map(Math.round).join(',')); });
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) { const a = shown[i], c = shown[j]; r.check(`标签 f${a.f + 1} 与 f${c.f + 1} 不重叠`, a.r <= c.l || c.r <= a.l || a.b <= c.t || c.b <= a.t); }
    for (const l of shown) { await clickLabel(t, l.f); const e = await entry(t.p); r.check(`点 f${l.f + 1} 标签进入 f${l.f + 1}`, e.fn === `f${l.f + 1}(x)=`, e.fn); await t.press('esc'); }
    await t.p.shot(SHOT('T3-' + (b / 3 + 1)));
    r.done(true, shown.map(l => l.vis).join(' ； '));
  }
};

/* 二维模板：每个模板里放一个幂，逐位置检查光标与落字一致 */
tests['TPL'] = async t => {
  const tpls = [[0, '分数'], [1, '幂'], [2, '平方根'], [3, 'n 次根'], [4, '自然指数'], [5, '对数'], [10, '绝对值'], [16, '求和'], [17, '乘积'], [18, '一阶导数'], [19, '二阶导数'], [21, '定积分'], [22, '不定积分'], [23, '极限'], [12, '2×2 矩阵'], [6, '分段函数']];
  await newPage(t, 'A');
  for (const [i, name] of tpls) {
    const r = rec('模板-' + name, `templates → ${name} → X ^ 2 ↓ + 1 → 逐位置 ←`, '每个位置光标与落字一致');
    await t.clear(); const before = (await t.field())?.value; await palette(t, 'templates', i); const ins = (await t.field())?.value; await t.press('X'); const afterX = await t.field(); await t.press('^ 2 down + 1');
    if (process.env.DEBUG) console.log('   [调试]', name, '清空后', JSON.stringify(before), '插入后', JSON.stringify(ins), '按 X 后', JSON.stringify(afterX?.value), '@' + afterX?.a, 'focus', afterX?.focus);
    let f = await t.field(); r.check('插入后内容', f.value.includes('x^(2)+1'), f.value);
    for (let n = 0; n < 40; n++) { const a = (await t.field()).a; await t.press('right'); if ((await t.field()).a === a) break; }
    const sw = await t.sweep(); r.check(`← 走遍 ${sw.stops.length} 个位置`, !sw.fails.length, sw.fails.join('；'));
    f = await t.field(); r.done(true, `${f.value} → 显示 ${f.vis}`);
  }
};

/* 电脑实体键盘（只在桌面尺寸做） */
tests['K'] = async t => {
  if (t.p.touch) return rec('键盘', '实体键盘', '').skip('手机尺寸不测实体键盘');
  let r = rec('键盘-1', '图像输入行：键盘打 x ^ 2 ↓ + 1', 'x²+1'); await newPage(t, 'B'); await t.press('X'); await t.press('del');
  await t.p.type('x^2'); let f = await t.field(); r.check('打 x^2 后在指数里', f.value === 'x^(2)' && depth(f.value, f.a) === 1, `${f.value} @${f.a}`); let pr = await t.probe(); r.check('光标处即落字处', pr.ok, pr.why);
  await t.p.key('ArrowDown'); f = await t.field(); r.check('↓ 退出指数', depth(f.value, f.a) === 0, `@${f.a}`);
  await t.p.type('+1'); f = await t.field(); r.done(f.value === 'x^(2)+1' && norm(f.vis) === 'x^{2}+1', `${f.value} / ${f.vis}`);
  r = rec('键盘-2', '键盘打 x^2 → → → 3，Backspace ×3，^5', 'x²·3；退格不越层（先选中上标再删）；x⁵'); await t.clear(); await t.p.type('x^2'); await t.p.key('ArrowRight'); await t.p.type('3'); f = await t.field();
  r.check('→ 退出后 3 在主行', f.value === 'x^(2)3', f.value); await t.p.key('Backspace'); await t.p.key('Backspace'); f = await t.field(); r.check('第二次退格不越层：不删，选中整个上标（ChatGPT 版 RELEASE.md 称官方实测“幂只选上标，保留底数”，待复核）', f.value === 'x^(2)' && f.a === 1 && f.b === 5, `${f.value} @${f.a}-${f.b}`);
  await t.p.key('Backspace'); f = await t.field(); r.check('第三次退格删掉上标、保留底数', f.value === 'x', f.value); await t.p.type('^5'); f = await t.field(); r.done(f.value === 'x^(5)', `${f.value} / ${f.vis}`);
  r = rec('键盘-3', '键盘打 x^2 → enter，再点标签改', '标签 x²，点开可改'); await t.p.key('Enter'); await sleep(100); await t.clear?.();
  const L = await labels(t.p); r.check('标签', norm(L.labels[0]?.vis) === 'f1(x)=x^{5}', L.labels[0]?.vis); await clickLabel(t, 0); f = await t.field(); r.check('点标签打开', f.value === 'x^(5)', f.value);
  await t.p.key('ArrowLeft'); await t.p.key('Backspace'); await t.p.type('2'); await t.p.key('Enter'); const L2 = await labels(t.p); r.done(norm(L2.labels[0]?.vis) === 'f1(x)=x^{2}', L2.labels[0]?.vis);
  r = rec('键盘-4', '计算器：键盘打 2^3 → + 1 Enter；2^3+1 Enter', '9；16'); await newPage(t, 'A');
  await t.p.type('2^3'); await t.p.key('ArrowRight'); await t.p.type('+1'); await t.p.key('Enter'); await t.p.type('2^3+1'); await t.p.key('Enter');
  const ans = await t.p.read(`[...document.querySelectorAll('#history .hist .answer')].slice(-2).map(a=>a.textContent.split(String.fromCharCode(92))[0].trim())`);
  r.done(ans[0] === '9' && ans[1] === '16', ans.join(' ; '));
};

(async () => {
  fs.mkdirSync('shots', { recursive: true });
  const p = await Page.open(null, +(process.env.CDP_PORT || 9333)); const [w, h, m, d] = VIEW; await p.viewport(w, h, { mobile: m, dpr: d });
  const t = new T(p, mode);
  for (const [id, fn] of Object.entries(tests)) {
    if (only.length && !only.includes(id)) continue;
    try { await fn(t); } catch (e) { rec(id, '（运行中断）', '').done(false, '测试脚本出错：' + e.message.split('\n')[0]); }
  }
  const errs = [...new Set(p.errors)];
  console.log('页面错误：', errs.length ? errs : '无');
  fs.mkdirSync('out', { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ build, mode, errors: errs, results: results.map(({ check, done, skip, ...x }) => x) }, null, 1));
  await p.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
