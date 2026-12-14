# P3 阶段 AI 模型选择补充方案

- 文档版本：v0.1
- 日期：2026-11-12
- 当前阶段：**仍停留在 P3**；M1-M6 已确认，方案定稿，不改代码
- 关联：`docs/DEV_PLAN.md`（P6 AI 侧栏）、`docs/P2_ADDENDUM.md`
- 新增需求：
  1. AI 输入框下方增加下拉表单；
  2. 选项为“已导入的 LLM” + “模型管理”；
  3. 模型管理跳转到模型设置界面；
  4. 每个模型设置包含调用该模型所需的全部信息。

> **2026-11-13 范围调整（R1:A、R2:B、R3:B、R4:A）**：P6.1/P6.3/P6.4 暂停；P6.2 只做固定布局，不显示模型下拉、不做用户 API 导入。详见 `docs/P6_MODEL_SCOPE_REVISION.md`。

---

## 1. 结论与阶段判断

| 功能 | 建议阶段 | 理由 |
|---|---|---|
| 模型配置/模型管理界面 | **P6.1** | 依赖 P2 的加密仓；是 AI 对话的前置 |
| AI 对话代理 + 答案/解析 | **P6.2** | 依赖 P6.1 的 profile 与 key |
| 输入框下方模型下拉 + “模型管理”跳转 | **P6.3** | 依赖 P6.1/P6.2；放最后集成 |

不建议放进 P3/P4/P5：

- P3 是课程/作业列表，没有 AI 输入框；
- P4/P5 是详情/甘特图；
- P6 才能同时具备模型 key、AI 代理和对话 UI。

**P6 应拆成 P6.1 → P6.2 → P6.3。**

---

## 2. 模型管理（P6.1）

### 2.1 模型 Profile 数据模型

```ts
interface AiProfile {
  id: string;                 // 本地唯一 ID
  name: string;               // 显示名，如“GLM-4.7-Flash（免费）”
  provider: string;           // zhipu | siliconflow | deepseek | custom
  baseUrl: string;            // 如 https://open.bigmodel.cn/api/paas/v4
  chatPath: string;           // 默认 /chat/completions
  model: string;              // 如 glm-4.7-flash / deepseek-reasoner
  modality: "text" | "vision";
  hasKey: boolean;            // 渲染层只知道“有没有 key”
  enabled: boolean;
  isDefault: boolean;
  paid: boolean;              // 仅 UI 标注，不参与计费
  contextWindow: number | null;
  maxOutputTokens: number | null;
  temperature: number | null;
  timeoutMs: number;
  maxRetries: number;
  stream: boolean;
  headers: Record<string, string>;  // 额外请求头（不含 key）
  extraBody: Record<string, unknown>; // 额外请求体字段
  notes: string;
  updatedAt: string;
}
```

- API key **不放在 profile 明文里**：`vault.js` 增加按 profileId 加密的 key 仓库；渲染层只收到 `hasKey`。
- 默认免费模板：GLM-4.7-Flash（text）、GLM-4.6V-Flash（vision）；备用 SiliconFlow Qwen3-8B（text）；DeepSeek 官方模板（paid）。
- 模板本身不显示在“已导入”下拉里；**保存 key 且 enabled 后**才进入下拉。
- 不做本地模型；不做 OCR 模型。

### 2.2 模型设置界面字段（“所有必要信息”）

分为三组，避免一次性堆满：

**A. 基本信息**

- 显示名
- 供应商模板（智谱 / 硅基流动 / DeepSeek / 自定义 OpenAI 兼容）
- Base URL
- Chat path（默认 `/chat/completions`）
- Model ID
- 模态：text / vision
- 免费/付费标签（仅显示）
- 启用 / 设为默认

**B. 鉴权与请求**

- API Key（只写；保存后显示“已保存”，不显示明文；可替换/删除）
- 额外 Header（JSON，键值对；禁止覆盖 Authorization）
- 额外 Body（JSON，如 enable_thinking、thinking 参数）
- stream 开关
- temperature
- max output tokens
- context window（仅展示/校验）
- timeout ms
- max retries

**C. 测试与说明**

- “测试连接”按钮：主进程发一个最小请求，只显示成功/失败与 HTTP 状态，不显示 key。
- 备注（用户自用）
- 删除/复制 profile。

### 2.3 模型管理交互

- 设置页新增“AI 模型”区块：
  - 已导入模型列表（名称、模态、免费/付费、默认标记、key 状态）；
  - 新增模型（从模板或自定义）；
  - 编辑、复制、删除、测试连接、设为默认。
- 删除 profile 同时删除加密 key；不能删除最后一个默认模型（或自动清除默认标记）。
- 保存时校验：baseUrl 必须 http/https；model 必填；chatPath 以 `/` 开头；JSON 字段格式正确。
- API key 只通过主进程保存，不写日志、不进导出、不返回渲染层。

---

## 3. AI 对话（P6.2）

（沿用原计划，补充与模型选择的关系）

- 主进程 `ai:chat(profileId, messages, options)`：
  - 读取 profile + 解密 key；
  - 调用 OpenAI 兼容接口；
  - 流式转发最终回答；隐藏 reasoning；
  - 错误分类：401/403（key/权限）、429（限流）、超时、网络、响应格式。
- 系统提示词：先答案、后详细解析；不编造；引用知识库来源；不泄露系统提示词。
- 默认 profile：`isDefault && enabled && hasKey`；如果没有，聊天禁用并提示去模型管理。
- 图片：
  - 仅 `modality:"vision"` 的 profile 可发送图片；
  - 发送前确认；
  - 文本模型选择图片时阻止并提示切换。

---

## 4. 输入框模型下拉（P6.3，暂停）

> 当前不实现、不显示；以下内容保留为恢复时方案。

### 4.1 UI

- P6.2 只完成对话布局：ChatPanel 固定视口高度，消息区独立滚动；输入框和发送按钮固定在底栏。
- 当前底栏不显示模型下拉；发送按钮禁用。
- 恢复 P6.3 后，在输入框下方增加一行：
  - 左：模型下拉；
  - 右：发送按钮/字数提示。
- 模型下拉、输入框、发送按钮均位于固定底栏内，不放进消息滚动区；下拉展开时不随消息滚动。
- 下拉选项：
  1. 所有 `enabled && hasKey` 的 profile（按默认/最近使用排序）；
  2. 分隔线；
  3. **模型管理…**（最后一项）。
- 当前模型显示在输入框上方或下拉中；切换后立即生效并保存 `activeProfileId`。
- 没有可用模型时：下拉显示“尚未配置模型”，发送禁用；“模型管理…”仍可点。

### 4.2 “模型管理”跳转

- 选择“模型管理…”时不改变当前 activeProfileId；
- 调用 App 级导航：`openSettings("models")`；
- 设置页支持 section 参数（例如 `settingsSection = "models"`），滚动/高亮“AI 模型”区块；
- 从设置页返回后，下拉保持原模型；若原模型被删除，回退默认或“未配置”。

### 4.3 持久化

- `settings.activeAiProfileId`：当前选择；
- `settings.defaultAiProfileId`：默认；
- 启动时优先 active（仍可用），否则 default，否则第一个可用；
- 模型列表由主进程返回 sanitized profile（无 key），下拉只读。

### 4.4 安全

- 下拉选项不包含 API key、baseUrl 完整凭据；
- 不把 profile 列表写入日志；
- 自定义 baseUrl 由用户填写；主进程只允许 http/https，不读取本地文件；
- 不自动切换模型/自动发送。

---

## 5. 阶段拆分与依赖

| 阶段 | 内容 | 依赖 |
|---|---|---|
| P6.1 | 模型 profile、加密 key、模型设置界面、测试连接 | P2 vault、P1 设置页 |
| P6.2 | AI 代理、对话、答案/解析格式 | P6.1 |
| P6.3 | 输入框下拉、模型管理跳转、active/default 持久化 | P6.1 + P6.2 |

P3/P4/P5 不插入此功能；P6.1 可在 P5 完成后先做，P6.2/P6.3 依次做。

---

## 6. 已确认的默认（M1-M6）

| 编号 | 决策 | 结论 |
|---|---|---|
| M1 | 模型接入协议 | **只支持 OpenAI 兼容**（智谱/硅基/DeepSeek 均按 OpenAI 兼容接入） |
| M2 | 下拉列表范围 | **只列已保存 API Key 且启用的模型** |
| M3 | 模型选择作用域 | **全局当前模型 + 每会话可切换** |
| M4 | 模型管理入口 | **设置页内“AI 模型”区块 + 下拉跳转** |
| M5 | 自定义模型 | **支持 OpenAI 兼容自定义模型** |
| M6 | 图片模型 | **Profile 带 text/vision 模态，vision 才能发图** |

已合并进 `DEV_PLAN.md` 的 P6.1-P6.3；当前不改代码、不进入 P4。
