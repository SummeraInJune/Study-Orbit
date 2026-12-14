# 学习帮（Study Orbit）

[简体中文](#简体中文) · [English](#english)

## 简体中文

学习帮（Study Orbit）是一款面向课程学习和日常习惯的 Windows 桌面规划软件，帮助学生整理课程、作业、个人任务与每日习惯。

当前软件版本：**0.2.2.0**。

### 功能

- 使用甘特图查看课程作业和截止时间。
- 管理个人待办和长期学习任务。
- 自主屏蔽不希望在规划界面中显示的课程或作业。
- 创建周期习惯并记录每日打卡。
- 使用可配置的桌面组件查看天气、提示、待办和学习进度。
- 调整桌面组件的模块、字体大小和布局。

### 隐私与使用范围

学习帮是独立项目，与学习通无隶属或认可关系。软件用于只读规划，不会提交或代答作业、上传作业内容，也不会修改账号资料。

规划数据和设置保存在本机。保存账号凭据为可选功能；系统加密可用时，软件使用 Electron 的 `safeStorage` 加密保存。启用基于位置的天气时，所选位置会用于向 Open-Meteo 请求天气数据。

### AI 声明

本项目的代码和文档在开发过程中使用了 AI 编程助手辅助编写，相关产出均经过人工审核与测试。

当前版本不包含 AI 功能：软件不调用大模型或 AI 服务，也不会将课程、作业、账号或本地规划数据发送给任何 AI 服务。

### 开发

应用源码位于 [`source/`](source/)。

```sh
cd source
npm ci
npm run dev
```

常用检查与构建命令：

```sh
npm run test:logic
npm run build
npm run build:native
npm run dist:win
```

构建 Windows 桌面集成需要 Windows C++ 构建工具和 Windows SDK。`npm run dist:win` 会生成 Windows x64 安装包。自签名需要在构建电脑上配置代码签名证书。

### 许可证

本项目采用 MIT 许可证，详见 [LICENSE](LICENSE)。第三方依赖仍遵循各自的许可证。

## English

Study Orbit is a Windows desktop planner for coursework and study routines. It helps students organize courses and assignments, track personal tasks, and build daily habits.

The current application version is **0.2.2.0**.

### Features

- View coursework and deadlines on a Gantt chart.
- Organize personal to-dos and long-term study tasks.
- Hide selected courses or assignments from the planner.
- Create recurring habits and record daily check-ins.
- Use a configurable desktop widget for weather, suggestions, tasks, and study progress.
- Adjust widget modules, font sizes, and layout to suit your desktop.

### Privacy and scope

Study Orbit is an independent project and is not affiliated with or endorsed by Chaoxing. It is designed as a read-only planner: it does not submit or answer assignments, upload work, or change account details.

Planning data and settings are stored locally. Saving account credentials is optional and uses Electron's `safeStorage` when operating-system encryption is available. If location-based weather is enabled, the selected location is used to request weather data from Open-Meteo.

### AI disclosure

The source code and documentation of this project were written with the help of AI coding assistants. All AI-assisted output was reviewed and tested by a human.

The current version does not include AI features: the application does not call large language models or AI services, and does not send course, assignment, account, or local planning data to any AI service.

### Development

The application source is in [`source/`](source/).

```sh
cd source
npm ci
npm run dev
```

Useful checks and build commands:

```sh
npm run test:logic
npm run build
npm run build:native
npm run dist:win
```

Building the Windows desktop integration requires the Windows C++ build tools and Windows SDK. `npm run dist:win` creates a Windows x64 installer. Self-signing requires a code-signing certificate configured on the build machine.

### License

This project is licensed under the MIT License. See [LICENSE](LICENSE). Third-party dependencies retain their respective licenses.
