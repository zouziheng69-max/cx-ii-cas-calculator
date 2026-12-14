/* 测试用的读屏与按键工具。读：只读 DOM（输入框内容、光标框、字形位置）。写：只通过 Page 的真实输入事件。 */
const { Page, sleep } = require('./cdp.js');

const READ_FIELD = `(()=>{const el=document.querySelector('#formula')||document.querySelector('#expr');if(!el)return null;
 const sh=el.closest('.mathshell'),c=sh.querySelector('.caret'),cr=c.hidden?null:c.getBoundingClientRect();
 const ser=n=>{if(n.nodeType===3)return n.textContent.replace(/[\\u2061-\\u2064]/g,'');if(n.nodeType!==1)return '';const t=n.tagName.toLowerCase(),k=[...n.children];
  if(t==='annotation')return '';if(t==='msup')return ser(k[0])+'^{'+ser(k[1])+'}';if(t==='msub')return ser(k[0])+'_{'+ser(k[1])+'}';if(t==='msubsup')return ser(k[0])+'_{'+ser(k[1])+'}^{'+ser(k[2])+'}';
  if(t==='mfrac')return '('+ser(k[0])+')/('+ser(k[1])+')';if(t==='msqrt')return '√('+k.map(ser).join('')+')';if(t==='mroot')return 'root('+ser(k[0])+';'+ser(k[1])+')';
  if(t==='munderover')return ser(k[0])+'_{'+ser(k[1])+'}^{'+ser(k[2])+'}';if(t==='munder')return ser(k[0])+'_{'+ser(k[1])+'}';
  return [...n.childNodes].map(ser).join('')};
 const m=sh.querySelector('.written math');
 return {id:el.id,value:el.value,a:el.selectionStart,b:el.selectionEnd,focus:document.activeElement===el,
  caret:cr&&{l:cr.left,t:cr.top,b:cr.bottom,h:cr.height},vis:m?ser(m).replace(/\\s+/g,''):sh.querySelector('.written').textContent,
  shell:(r=>({t:r.top,b:r.bottom,l:r.left,r:r.right}))(sh.getBoundingClientRect())}})()`;

const READ_GLYPHS = ch => `(()=>{const el=document.querySelector('#formula')||document.querySelector('#expr');if(!el)return [];const sh=el.closest('.mathshell');
 return [...sh.querySelectorAll('.written [data-pos]')].filter(n=>n.textContent.trim()===${JSON.stringify(ch)}&&!n.querySelector('[data-pos]')).sort((a,b)=>+a.dataset.pos-+b.dataset.pos)
  .map(n=>{const r=document.createRange();r.selectNodeContents(n);let b=r.getBoundingClientRect();if(!b.width)b=n.getBoundingClientRect();return {l:b.left,t:b.top,b:b.bottom,r:b.right}})})()`;

const READ_KEYS = `Object.fromEntries([...document.querySelectorAll('#keys [data-key]')].map(b=>{const r=b.getBoundingClientRect();return [b.dataset.key,[r.left+r.width/2,r.top+r.height/2]]}))`;

/* 光标所在的指数层数（由输入框里的文字算出，只读） */
function depth(v, a) { let st = []; for (let i = 0; i < a && i < v.length; i++) { if ('([{'.includes(v[i])) st.push(i); else if (')]}'.includes(v[i])) st.pop(); } return st.filter(o => v[o] === '(' && v[o - 1] === '^').length; }

class T {
  constructor(p, name) { this.p = p; this.name = name; this.keys = null; }
  async loadKeys() { this.keys = await this.p.read(READ_KEYS); }
  async at(x, y) { if (this.p.touch) await this.p.tap(x, y); else await this.p.click(x, y); }
  async press(seq) {
    if (!this.keys) await this.loadKeys();
    for (const id of seq.split(' ').filter(Boolean)) { const k = this.keys[id]; if (!k) throw Error('no key ' + id); await this.at(k[0], k[1]); }
  }
  async field() { return this.p.read(READ_FIELD); }
  /* 所见即所得：在当前光标处按 + ，新 + 必须出现在光标画的位置；然后按 del 还原 */
  async probe() {
    const f0 = await this.field();
    if (!f0) return { ok: false, why: '没有输入框' };
    if (!f0.caret) return { ok: false, why: '光标不可见', pos: f0.a };
    const k = (f0.value.slice(0, f0.a).match(/\+/g) || []).length;
    await this.press('+');
    const f1 = await this.field(), gl = await this.p.read(READ_GLYPHS('+'));
    let res = { pos: f0.a, ok: true, why: '' };
    if (f1.value !== f0.value.slice(0, f0.a) + '+' + f0.value.slice(f0.a)) res = { pos: f0.a, ok: false, why: '插入位置不对：' + f1.value };
    else if (!gl[k]) res = { pos: f0.a, ok: false, why: '找不到新加的 +' };
    else {
      const g = gl[k], cy = (g.t + g.b) / 2, c = f0.caret, dx = g.l - c.l;
      const okV = cy >= c.t - 3 && cy <= c.b + 3, okH = dx >= -8 && dx <= 18;
      if (!okV) res = { pos: f0.a, ok: false, why: `高度不对：光标 ${c.t.toFixed(0)}–${c.b.toFixed(0)}，+ 中心 ${cy.toFixed(0)}` };
      else if (!okH) res = { pos: f0.a, ok: false, why: `横向差 ${dx.toFixed(0)}px` };
    }
    await this.press('del');
    const f2 = await this.field();
    if (f2.value !== f0.value || f2.a !== f0.a) { res.ok = false; res.why += `｜del 未还原（${f2.value} @${f2.a}）`; }
    return res;
  }
  async clear() {
    for (let round = 0; round < 6; round++) {
      let f = await this.field();
      if (!f || !f.value) return true;
      for (let n = 0; n < 80; n++) { const a = f.a; await this.press('right'); f = await this.field(); if (f.a === a) break; }
      for (let n = 0, same = 0; n < 200 && f.value && same < 3; n++) { const k = f.value + '|' + f.a; await this.press('del'); f = await this.field(); same = f.value + '|' + f.a === k ? same + 1 : 0; }
    }
    const f = await this.field(); return !f || !f.value;
  }
  /* 从当前位置一路按 ← ，每个停留点做一次所见即所得检查 */
  async sweep() {
    const fails = [], stops = [];
    for (let n = 0; n < 60; n++) {
      const r = await this.probe(); stops.push(r.pos); if (!r.ok) fails.push(`@${r.pos} ${r.why}`);
      const a = (await this.field()).a; await this.press('left'); if ((await this.field()).a === a) break;
    }
    return { stops, fails };
  }
}

async function fresh(p, url) {
  await p.goto('about:blank');
  await p.send('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'all' });
  await p.goto(url);
}

module.exports = { Page, sleep, T, fresh, depth, READ_FIELD, READ_GLYPHS, READ_KEYS };

/* 找到屏幕上显示某段文字的菜单项/按钮（只读位置），然后用真实点击点它 */
T.prototype.clickText = async function (re, scope = 'button') {
  const r = await this.p.read(`(()=>{const re=new RegExp(${JSON.stringify(re.source)},${JSON.stringify(re.flags)});const c=[...document.querySelectorAll(${JSON.stringify(scope)})].filter(e=>e.offsetParent&&re.test(e.textContent.trim()));if(!c.length)return null;const e=c[c.length-1],b=e.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2,e.textContent.trim().slice(0,40)]})()`);
  if (!r) { try { await this.p.shot('shots/notfound-' + Date.now() + '.png'); } catch {} throw Error('屏幕上找不到：' + re); }
  await this.at(r[0], r[1]); await sleep(150); return r[2];
};
T.prototype.menuTexts = function () { return this.p.read(`[...document.querySelectorAll('button')].filter(b=>b.offsetParent&&b.closest('[class*=menu],#menus,.popup')).map(b=>b.textContent.trim().slice(0,40))`); };
