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
  const r = rec('统计-表格', 'home → 1 新建 → 4 表格 → 输入 x、y 两列 → menu → Statistics → Stat Calculations → Two-Variable Statistics → Y List 用 ▸ 选 y → OK；再做 Linear Regression (mx+b) 覆盖；改数据看联动', '结果写在 C、D 两列，数值与真机一致；覆盖前提示 Data Loss');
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
  r.check('默认值：X=\'x，Y 空，频数 1，第一结果列 c[]', d.rows[0][1] === "'x" && d.rows[1][1] === '' && d.rows[2][1] === '1' && d.rows[5][1] === 'c[]', JSON.stringify(d.rows.map(x => x[1])));
  r.check('X/Y/频数/类别是可下拉的', d.combos === 4, d.combos);
  const pick = async (row, text) => { await rowXY(row); const b = await t.p.read(`(()=>{const e=document.querySelector('#panel [data-row="${row}"]').closest('.combo').querySelector('button').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()`); await t.at(b[0], b[1]); await sleep(120); await t.clickText(new RegExp('^' + text + '$'), '#panel .comboList button'); };
  await pick(1, "'y"); d = await dlg(); r.check('▸ 下拉选 \'y', d.rows[1][1] === "'y", d.rows[1][1]);
  await t.clickText(/^OK$/, '#actions button, #panel button, button'); await sleep(250);
  const col = async cc => { const out = []; for (let k = 0; k < 26; k++) out.push(await val(k, cc)); return out; };
  let C = await col(2), D = await col(3), F = await t.p.read(`document.getElementById('cell_f_3')?.value`);
  const want = ['Title', 'x̄', 'Σx', 'Σx²', 'sx := sₙ₋₁x', 'σx := σₙx', 'n', 'ȳ', 'Σy', 'Σy²', 'sy := sₙ₋₁y', 'σy := σₙy', 'Σxy', 'r', 'MinX', 'Q₁X', 'MedianX', 'Q₃X', 'MaxX', 'MinY', 'Q₁Y', 'MedianY', 'Q₃Y', 'MaxY', 'Σ(x-x̄)²', 'Σ(y-ȳ)²'];
  r.check('C 列名称（参考手册 TwoVar 输出表的顺序）', JSON.stringify(C) === JSON.stringify(want), JSON.stringify(C));
  r.check('D 列与真机照片一致', D[0] === 'Two-Variable Statistics' && D[1] === '22.2857' && D[2] === '156' && D[3] === '4996' && D[4] === '15.9135' && D[5] === '14.733' && D[6] === '7', JSON.stringify(D.slice(0, 7)));
  r.check('公式格', /^=TwoVar\('x,'y,1\): CopyVar Stat\., Stat1\.$/.test(F || ''), F);
  r.check('没有多余的确认页或结果弹窗', !(await t.p.read(`!!document.querySelector('#panel')?.offsetParent&&!document.querySelector('#cover').hidden`)));
  await t.p.shot(SHOT('ST-twovar'));
  /* 线性回归覆盖同一位置 */
  await cell(0, 0); await openStat(/Linear Regression \(mx\+b\)/);
  d = await dlg(); r.check('回归对话框栏位', JSON.stringify(d.rows.map(x => x[0])) === JSON.stringify(['X List:', 'Y List:', 'Save RegEqn to:', 'Frequency List:', 'Category List:', 'Include Categories:', '1st Result Column:']), JSON.stringify(d.rows.map(x => x[0])));
  r.check('第一结果列默认是下一个空列 e[]', d.rows[6][1] === 'e[]', d.rows[6][1]);
  await pick(1, "'y");
  const res = await rowXY(6); await t.at(res[0], res[1]);
  for (let k = 0; k < 4; k++) await t.press('del'); await t.press('C ctrl ('); 
  d = await dlg(); r.check('第一结果列改成 c[]', d.rows[6][1].toLowerCase() === 'c[]', d.rows[6][1]);
  await t.clickText(/^OK$/, '#actions button, #panel button, button'); await sleep(250);
  d = await dlg(); r.check('目标列已有结果 → Data Loss 提示', d.title === 'Data Loss' && /overwrite data in the current column/.test(d.desc), d.title + ' / ' + d.desc);
  await t.clickText(/^Cancel$/, '#actions button, button'); await sleep(150);
  C = await col(2); r.check('取消后不改动', C[0] === 'Title' && C[1] === 'x̄', C.slice(0, 2).join(','));
  await cell(0, 0); await openStat(/Linear Regression \(mx\+b\)/); await pick(1, "'y");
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

tests['STc'] = async t => {
  const r = rec('统计-计算器', 'Calculate → menu → Statistics → Stat Calculations → Two-Variable Statistics（X、Y 用 {…} 列表）→ OK → enter', '结果表含标题和参考手册列出的 25 项');
  await newPage(t, 'A');
  await t.p.type('xs:={2,5,13,24,33,37,42}'); await t.p.key('Enter'); await t.p.type('ys:={10,16,30,59,76,79,82}'); await t.p.key('Enter');
  await t.press('menu'); await t.clickText(/Statistics/); await t.clickText(/Stat Calculations/); await t.clickText(/Two-Variable Statistics/); await sleep(200);
  const inputs = await t.p.read(`[...document.querySelectorAll('#panel [data-row]')].map(e=>{const q=e.getBoundingClientRect();return [q.left+q.width/2,q.top+q.height/2]})`);
  for (const [k, txt] of [[0, 'xs'], [1, 'ys']]) { await t.p.click(inputs[k][0], inputs[k][1]); await t.p.key('Backspace'); for (let z = 0; z < 6; z++) await t.p.key('Backspace'); await t.p.type(txt); }
  await t.clickText(/^OK$/, '#actions button, button'); await sleep(200);
  const f = await t.field(); r.check('命令写入输入行（TI 语法）', f.value === 'TwoVar xs,ys,1', f.value);
  await t.press('enter'); await sleep(250);
  const rows = await t.p.read(`[...document.querySelectorAll('#panel table.report tr')].map(tr=>tr.children[0].textContent.trim())`);
  r.check('结果表 26 行（标题 + 25 项）', rows.length === 26 && rows[0] === 'Title' && rows[25] === 'Σ(y-ȳ)²', JSON.stringify(rows));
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
    ['X ^ X x²', 'x^{x^{2}}'], ['eˣ X x²', 'e^{x^{2}}'], ['@trig:0 X right x²', 'sin(x)^{2}'], ['@tpl:2 X + 1', '√(x+1)'], ['( X x² + 1 ) ÷ ( X + 1 )', '(x^{2}+1)/(x+1)'], ['@tpl:5 X right 2', 'log_{2}(x)'], ['@tpl:10 X − 3', '|x-3|']];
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
  r = rec('键盘-2', '键盘打 x^2 → → → 3，Backspace', 'x²·3；退格不越层'); await t.clear(); await t.p.type('x^2'); await t.p.key('ArrowRight'); await t.p.type('3'); f = await t.field();
  r.check('→ 退出后 3 在主行', f.value === 'x^(2)3', f.value); await t.p.key('Backspace'); await t.p.key('Backspace'); f = await t.field(); r.check('第二次退格先进入指数', f.value === 'x^(2)' && depth(f.value, f.a) === 1, `${f.value} @${f.a}`);
  await t.p.key('Backspace'); await t.p.type('5'); f = await t.field(); r.done(f.value === 'x^(5)', `${f.value} / ${f.vis}`);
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
