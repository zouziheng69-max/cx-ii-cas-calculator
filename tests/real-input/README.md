# 真实输入测试

用 Chrome 的调试协议向页面发送真实的鼠标、触摸和键盘事件（浏览器当作硬件输入处理），
不调用页面内部函数，也不改输入框内容或程序状态；只读取屏幕上显示的结果
（输入框内容、光标位置、字形位置、标签、数值表）。分析工具的结果画在画布上，
这一项额外只读地读取结果标记来核对数值。

## 运行

```sh
# 1. 在仓库根目录起一个本地服务器（另开终端）
python3 -m http.server 8765 --bind 127.0.0.1
# 2. 起一个无界面的测试用 Chrome（独立的临时配置，不碰日常浏览器）
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
  --remote-debugging-port=9333 --user-data-dir=/tmp/cx-test-profile about:blank &
# 3. 运行（需要 Node 22 以上）
cd tests/real-input
HTTP_PORT=8765 node spec.js index desk     # 电脑窗口、鼠标
HTTP_PORT=8765 node spec.js index phone    # 手机竖屏、触摸
HTTP_PORT=8765 node spec.js index land     # 手机横屏、触摸
HTTP_PORT=8765 node spec.js index desk 01 07 TPL   # 只跑指定的几项
```

结果写在 `out/`，截图在 `shots/`。手机尺寸是浏览器模拟的触摸屏，不等于真机测试。
