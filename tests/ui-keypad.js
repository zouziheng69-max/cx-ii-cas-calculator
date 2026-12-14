/* 键盘与光标的真机式测试（不调用内部函数，只点屏幕按键、只读屏幕上画出的内容）
   用法：在浏览器打开计算器（图形页或计算器页都行），在控制台运行：
     await import('./tests/ui-keypad.js'); UITest.run()
   或把本文件内容粘进控制台后运行 UITest.run()。会在当前输入行里打字再清空。 */
(() => {
  const keyBtn = id => document.querySelector(`#keys [data-key="${CSS.escape(id)}"]`);
  function tap(id) {
    const b = keyBtn(id);
    if (!b) throw Error('没有按键 ' + id);
    const r = b.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, view: window };
    b.dispatchEvent(new PointerEvent('pointerdown', o));
    b.dispatchEvent(new MouseEvent('mousedown', o));
    b.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
    b.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 }));
    b.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 }));
  }
  const press = seq => seq.split(' ').filter(Boolean).forEach(tap);
  const field = () => document.querySelector('#formula') || document.querySelector('#expr');
  const shellOf = el => el.closest('.mathshell');
  const caretBox = el => { const c = shellOf(el).querySelector('.caret'); return c.hidden ? null : c.getBoundingClientRect(); };
  const glyphs = (el, ch) => [...shellOf(el).querySelectorAll('.written [data-pos]')]
    .filter(n => n.textContent.trim() === ch && !n.querySelector('[data-pos]'))
    .sort((a, b) => +a.dataset.pos - +b.dataset.pos);
  const inkBox = n => { const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); return b.width ? b : n.getBoundingClientRect(); };

  function clear() {
    if (!field()) tap('right');
    for (let round = 0; round < 8 && field() && field().value; round++) {
      const el = field();
      for (let n = 0; n < 200; n++) { const p = el.selectionStart; tap('right'); if (el.selectionStart === p) break; }
      for (let n = 0, same = 0; n < 400 && el.value && same < 3; n++) { const k = el.value + '|' + el.selectionStart; tap('del'); same = el.value + '|' + el.selectionStart === k ? same + 1 : 0; }
    }
    return field() && !field().value;
  }

  /* 在当前光标处按 +：新的 + 必须出现在光标画的位置（同一高度层、紧挨光标） */
  function probe(el) {
    const before = el.value, pos = el.selectionStart, c = caretBox(el);
    if (!c || !c.height) return { pos, ok: false, why: '光标不可见' };
    const k = (before.slice(0, pos).match(/\+/g) || []).length;
    tap('+');
    const after = el.value;
    let res = { pos };
    if (after !== before.slice(0, pos) + '+' + before.slice(pos)) res = { pos, ok: false, why: '插入位置不对：' + after };
    else {
      const g = glyphs(el, '+')[k];
      if (!g) res = { pos, ok: false, why: '找不到新加的 +（' + after + '）' };
      else {
        const r = inkBox(g), cy = (r.top + r.bottom) / 2, dx = r.left - c.left;
        const okV = cy >= c.top - 3 && cy <= c.bottom + 3, okH = dx >= -8 && dx <= 18;
        res = { pos, ok: okV && okH, why: okV ? (okH ? '' : `横向偏了 ${Math.round(dx)}px`) : `高度不对：光标 ${Math.round(c.top)}–${Math.round(c.bottom)}，+ 的中心 ${Math.round(cy)}` };
      }
    }
    tap('del');
    if (el.value !== before) { res.ok = false; res.why += '｜del 没有还原：' + el.value; }
    else if (el.selectionStart !== pos) { res.ok = false; res.why += '｜del 后光标跑到 ' + el.selectionStart; }
    return res;
  }

  /* 输入一串按键，然后从末尾一路按 ← 走到开头，每一个光标停留点都做一次检查 */
  function sweep(keys) {
    if (!clear()) return { keys, fail: ['清不空输入行'] };
    press(keys);
    const el = field(), value = el.value, stops = [], fail = [];
    for (let n = 0; n < 60; n++) {
      const r = probe(el);
      stops.push(r.pos);
      if (!r.ok) fail.push(`@${r.pos} ${r.why}`);
      const p = el.selectionStart;
      tap('left');
      if (el.selectionStart === p) break;
    }
    return { keys, value, stops: stops.join(','), fail };
  }

  /* 结构导航：按键序列之后，光标应停在 want，并且检查一次所见即所得 */
  function nav(keys, wantValue, wantPos) {
    if (!clear()) return { keys, fail: ['清不空输入行'] };
    press(keys);
    const el = field(), r = probe(el), fail = [];
    if (el.value !== wantValue) fail.push('内容 ' + el.value + '，应为 ' + wantValue);
    if (el.selectionStart !== wantPos) fail.push('光标在 ' + el.selectionStart + '，应在 ' + wantPos);
    if (!r.ok) fail.push(r.why);
    return { keys, value: el.value, fail };
  }

  window.UITest = {
    tap, press, field, clear, probe, sweep, nav,
    run() {
      const out = [];
      for (const k of ['X ^ 2', 'X x² + 1', '( X + 1 ) ^ 3', 'eˣ X', '1 ÷ X', '1 ÷ X ^ 2', '2 ^ X ^ 2', 'X ^ 2 + 1 ÷ 2', '3 X x² − 2 X + 1', 'X ^ (-) 1', '2 + 1 ÷ X', '2 ^ ( 1 ÷ X )', '( X + 1 ) ÷ ( X − 1 )', 'X x² × eˣ X'])
        out.push(sweep(k));
      out.push(nav('X ^ 2 down', 'x^(2)', 5));
      out.push(nav('X ^ 2 right', 'x^(2)', 5));
      out.push(nav('X x² up', 'x^(2)', 4));
      out.push(nav('X ^ 2 down + 1', 'x^(2)+1', 7));
      out.push(nav('X ^ 2 + 1', 'x^(2+1)', 6));
      out.push(nav('2 ^ X ^ 2 down', '2^(x^(2))', 8));
      out.push(nav('2 ^ X ^ 2 down down', '2^(x^(2))', 9));
      out.push(nav('X x² left left left', 'x^(2)', 1));
      clear();
      const bad = out.filter(o => o.fail.length);
      return (bad.length ? `FAIL ${bad.length}/${out.length}\n` : `PASS ${out.length}/${out.length}\n`) +
        out.map(o => (o.fail.length ? '✗ ' : '✓ ') + o.keys + '  →  ' + (o.value ?? '') + (o.stops ? '  停留点[' + o.stops + ']' : '') + (o.fail.length ? '\n    ' + o.fail.join('\n    ') : '')).join('\n');
    }
  };
})();
