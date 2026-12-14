# CX II CAS 图形计算器

一个在浏览器里运行的图形 / CAS 计算器，面向 IB AA HL 等课程。界面支持中文和英文，点工具栏的「中/EN」切换。整个程序是一个 HTML 文件，离线可用，手机上也能添加到主屏幕当作 App 使用。

## 使用

- 在线使用：**https://zouziheng69-max.github.io/cx-ii-cas-calculator/**
- 离线使用：联网打开一次网页版后会自动缓存，之后断网也能打开；手机上可以“添加到主屏幕”。也可以下载 `index.html`，双击用浏览器打开。
- 手机：用 Safari / Chrome 打开后，选择“添加到主屏幕”。

## 功能

- 精确模式与真机一致：分数、根式、ln(2)、e²、sin(1)、π/4+1 等保留符号形式，ans 和变量也保留精确值；科学计数法显示
- 求导、积分（含反常积分）、极限、级数求和
- 多项式化简、因式分解、展开，方程与方程组求解（含复数根）
- 二项 / 泊松 / 正态分布，统计与回归
- 矩阵、向量、复数运算
- 函数作图

## 已知限制

- 微分方程只支持一阶
- 三角方程不给出通解
- 极限的精确值支持有理数、π、e、根式和对数（如 ln 2、ln(3/2)、e², π²/6）；收敛极慢的极限（如 ln x / ln 2x）可能给出 undef

## 文件

| 文件 | 说明 |
|---|---|
| `index.html` | 全部代码（界面 + 计算引擎，内嵌 KaTeX） |
| `app.webmanifest`、`icon-*.png` | 添加到主屏幕用的配置和图标 |
| `sw.js` | 离线缓存（联网时在后台自动更新） |

## 声明

本项目是独立的学习工具，与 Texas Instruments 无任何关联，不代表任何官方产品。TI-Nspire 是 Texas Instruments 的商标。

## 许可

本项目代码使用 [MIT License](LICENSE)。内嵌的 [KaTeX](https://github.com/KaTeX/KaTeX) 同样使用 MIT License，版权归 Khan Academy 及其贡献者所有，见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
