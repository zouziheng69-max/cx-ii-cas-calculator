/* 真实输入驱动：通过 Chrome DevTools 协议发送鼠标、触摸、键盘事件（浏览器内部当作真实硬件输入处理）。
   页面状态只读：读取输入框内容、光标位置、屏幕上字形的位置，不调用页面内部函数、不改内部变量。 */
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Page {
  static async open(url, port = 9333) {
    const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const p = new Page(t.webSocketDebuggerUrl, t.id, port);
    await p.ready;
    await p.send('Page.enable'); await p.send('Runtime.enable');
    /* 页面处于前台、拥有焦点（真机上前台页面就是这样）；否则无界面浏览器里触摸不会触发 focus 事件 */
    await p.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    p.errors = [];
    p.listeners.push(d => {
      if (d.method === 'Runtime.exceptionThrown') p.errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') p.errors.push(d.params.args.map(a => a.value ?? a.description).join(' '));
    });
    if (url) await p.goto(url);
    return p;
  }
  constructor(ws, id, port) {
    this.n = 0; this.cb = new Map(); this.listeners = []; this.id = id; this.port = port; this.touch = false;
    this.ws = new WebSocket(ws);
    this.ready = new Promise(r => (this.ws.onopen = r));
    this.ws.onmessage = m => {
      const d = JSON.parse(m.data);
      if (d.id && this.cb.has(d.id)) { const [res, rej] = this.cb.get(d.id); this.cb.delete(d.id); d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result); }
      else if (d.method) for (const l of [...this.listeners]) l(d);
    };
  }
  send(method, params = {}) { const id = ++this.n; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => this.cb.set(id, [res, rej])); }
  once(method, timeout = 15000) {
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout ' + method)), timeout);
      const l = d => { if (d.method === method) { clearTimeout(t); this.listeners.splice(this.listeners.indexOf(l), 1); res(d.params); } };
      this.listeners.push(l);
    });
  }
  async close() { try { await fetch(`http://127.0.0.1:${this.port}/json/close/${this.id}`); } catch {} try { this.ws.close(); } catch {} }
  async goto(url) { const w = this.once('Page.loadEventFired'); await this.send('Page.navigate', { url }); await w; await sleep(500); }
  async reload() { const w = this.once('Page.loadEventFired'); await this.send('Page.reload', { ignoreCache: true }); await w; await sleep(500); }
  /* 只读：在页面里求值（用于读取屏幕状态） */
  async read(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async viewport(w, h, { mobile = false, dpr = 1 } = {}) {
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile, screenWidth: w, screenHeight: h });
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    this.touch = mobile; await sleep(400);
  }
  /* 鼠标单击 / 双击 */
  async click(x, y, count = 1) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (let k = 1; k <= count; k++) {
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: k });
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: k });
    }
    await sleep(40);
  }
  async hover(x, y) { await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(40); }
  /* 手指轻点（触摸屏） */
  async tap(x, y) { await this.send('Input.synthesizeTapGesture', { x, y, gestureSourceType: 'touch' }); await sleep(60); }
  /* 拖动：鼠标或手指 */
  async drag(x0, y0, x1, y1, steps = 8) {
    if (this.touch) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
      for (let k = 1; k <= steps; k++) await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * k / steps, y: y0 + (y1 - y0) * k / steps, id: 1 }] });
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
      for (let k = 1; k <= steps; k++) await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (x1 - x0) * k / steps, y: y0 + (y1 - y0) * k / steps, button: 'left', buttons: 1 });
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1 });
    }
    await sleep(80);
  }
  async wheel(x, y, dy) { await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy }); await sleep(80); }
  /* 电脑实体键盘 */
  async key(name, mods = 0) {
    const vk = { ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Backspace: 8, Enter: 13, Escape: 27, Tab: 9, Delete: 46 }[name];
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods });
    if (name === 'Enter') await this.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', text: '\r', modifiers: mods });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods });
    await sleep(30);
  }
  async type(str) {
    for (const ch of str) {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    }
    await sleep(30);
  }
  async shot(file, clip) {
    const r = await this.send('Page.captureScreenshot', clip ? { format: 'png', clip: { ...clip, scale: 1 } } : { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  }
}
module.exports = { Page, sleep };
