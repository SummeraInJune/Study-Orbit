# 日常组件缩放与边缘吸附 V4 调试报告

- 日期：2026-12-02
- 方案：`docs/DESKTOP_WIDGETS_RESIZE_SNAP_PLAN.md`
- 环境：Windows 11 build 26200，Electron 45.3.1，x64，隔离 fixture userData
- 数据：仅使用合成 fixture；未使用真实账号、课程或作业数据

## 1. 实施结果

- `desktop-settings.js` 升至 settings V4，daily 默认 `460×720`，允许 `360×640` 至 `900×1200`；折叠高度仍为 48。
- 最低高度从方案建议的 480 调整为 **640**：实测 360×480 时待办/时间线列表被压缩到不可操作；360×640 时两个模块标题、操作按钮和各自列表均可达，根面板无整体滚动。该常量已写入代码和本报告。
- V1/V2/V3 设置迁移到 V4：保留 x/y、折叠、视图、桌面适配、启动/天气/轮播偏好；迁移幂等。
- `WidgetManager` 支持可变尺寸、实时 apply、最终 commit 持久化、折叠保留展开宽高、display clamp、12 DIP 边缘吸附和 native host 恢复时保留 live bounds。
- `WidgetResizeHandles` 增加 8 个 renderer 指针手柄（n/s/e/w/ne/nw/se/sw），仅展开状态显示；透明边缘区使用 `no-drag`，Escape/pointercancel/窗口失焦/卸载会收尾。
- 主进程新增 `widgets:resize`，仅允许 daily 自身；宽高由主进程 clamp，live resize 不写磁盘，提交时只持久化最终 bounds。
- 右侧/底部吸附使用 `display.bounds`；最终流程为 display clamp → snap → display clamp → apply → persist。

## 2. 自动/隔离验证

```text
npm run test:logic
tests 33, pass 32, fail 0

npm run build
通过

npm run build:native
通过（VS2026/MSVC，Node-API）
```

CDP fixture（native attached）实测：

- 8 个 resize handle 存在。
- 东侧手柄拖动 +120 DIP：content 宽从 460 增加到约 580，提交后 state width 记录为最终值；高不变。
- 8 个方向逐一拖动 40 DIP：e/w 改宽和 x，n/s 改高和 y，四角同时改两边；结果方向正确。
- 最小输入 `100×100`：clamp 到 `360×640`；靠近左上 `5,6` 提交后吸附到 `0,0`。
- 最大输入 `9999×9999`：clamp 到 `900×1200`。
- 距离边界超过 12 DIP（30,30）不吸附；普通中间位置不移动。
- 折叠后宽度保留，展开恢复最后宽高；重启后 state/live 宽高保留。
- 最小 360×640：daily 根/内容无整体滚动，待办列表和时间线列表各自可滚动；8 个 handle 仍可用。

## 3. 未验证/风险

- 真实物理鼠标拖动 8 个方向、中文 IME 输入、日期/城市下拉在 attached 模式下的完整人工验收未完成；CDP 合成指针和脚本只作为自动化证据。
- 多 DPI（100/125/150/200）、多显示器负坐标、屏幕拔除、Explorer 重启恢复、任务栏“显示桌面”按钮尚未完成完整 Windows 交互验收。
- native attached 下全局坐标与窗口边框存在少量 offset（content/screen 与 outer state 不是同一像素基准），当前以主进程/状态 bounds 为准；不得把该结果扩大为所有 DPI 已验证。
- 标题栏系统拖动后的 move debounce 吸附、真实 Windows 手工拖动缩放、打包安装后的 native `.node` 加载未验证。
- 自动化测试不写入真实 store；生产数据、Cookie/vault 未操作。

## 4. 运行

```bash
cd source
npm run build:native
npm run test:logic
npm run build
# 使用临时 ASSIGNMENT_ASSISTANT_USER_DATA 启动隔离 fixture 后
DEBUG_CDP_PORT=9250 node scripts/debug-v4-resize.mjs
```

测试必须使用临时 userData，跳过真实认证/同步；本报告不包含真实课程、作业、URL、Cookie 或账号信息。
