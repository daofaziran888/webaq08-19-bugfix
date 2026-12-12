# 窄屏台账行为验证台

用无头 Chromium 在 390 CSS 像素宽的视口里驱动真实应用，覆盖操作列错位、键盘可达、
跨窗口数据同步、校对门禁与导出清单等验收场景。**仅用于本地回归，不参与生产构建。**

## 前置

```bash
cd frontend
npm ci
npm run build          # 验证台默认加载 dist 产物
chromium --headless --no-sandbox --disable-gpu \
  --remote-debugging-port=9222 --window-size=900,900 about:blank &
node harness/prod-server.mjs        # 同源托管 dist 与本目录，默认 5176
```

## 运行

```bash
APP_PORT=5176 node harness/cdp-run.mjs           # 主场景：47 项断言
APP_PORT=5176 node harness/cdp-run.mjs keyboard  # 键盘 Tab/Enter 场景
```

退出码为 0 且输出 `STATE=passed` 即全部通过。开发模式下可改用 `npm run dev`
（默认 5173/5174），把 `APP_PORT` 指向对应端口即可。

## 覆盖要点

- 42 条长短混合稿件横滚到操作列后，标题检索、空结果、重置、单位查询各状态下
  操作列边界横向变化 ≤ 2px、可见宽度始终大于 0，无需重新横滚。
- Tab 可到达当前短稿的「送交审读」，Enter 只改变这一篇稿，动作后焦点回到同一按钮。
- 两个窗口间通过 `storage` 事件静默同步：复核员无需重新查询即可核准新登记的短稿；
  输入框中未提交的草稿查询不会串入结果，主动提交后才显示对应稿件。
- 校对台仅留草稿（未提交）时核准被拒绝，短稿保持待审读；提交通过意见后才可核准，
  导出清单只含当前查询命中且已核准的记录。
