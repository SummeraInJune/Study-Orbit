<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";
import DesktopWidgetSettings from "./DesktopWidgetSettings.vue";
import VisibilitySettings from "./VisibilitySettings.vue";
import AppearanceSettings from "./AppearanceSettings.vue";

const login = ref({ state: "checking", title: "", error: "" });
const vault = ref({
  exists: false,
  hasCookies: false,
  hasCredentials: false,
  encryptionAvailable: false,
  loadError: null,
});
const message = ref("");
const busy = ref("");
const rememberCredentials = ref(false);
const hasCredentials = ref(false);
const username = ref("");
const password = ref("");
const maxWorksPerCourse = ref(50);
const maxWorksTotal = ref(300);
let unsubscribeAuth = null;

async function handleAuthChanged(payload) {
  if (!payload?.loggedIn) return;
  login.value = { state: "yes", title: "", error: "" };
  message.value = payload.error
    ? `登录成功，但 Cookie 加密保存失败：${payload.error}`
    : payload.cookieSaved
      ? `登录成功，已自动加密保存 Cookie ${payload.cookieSaved} 条。`
      : "登录成功，已自动保存当前会话。";
  await loadVaultStatus();
}

const loginLabel = () => {
  if (login.value.state === "checking") return "检查中…";
  if (login.value.state === "yes") return "已登录";
  if (login.value.state === "no") return "未登录 / 会话失效";
  return "未检查";
};

async function run(label, task) {
  if (busy.value) return null;
  busy.value = label;
  message.value = "";
  try {
    return await task();
  } catch (error) {
    message.value = error?.message || String(error);
    return null;
  } finally {
    busy.value = "";
  }
}

async function loadVaultStatus() {
  const result = await api.getAuthStatus();
  if (result?.vault) {
    vault.value = result.vault;
    hasCredentials.value = result.vault.hasCredentials === true;
    if (result.vault.hasCredentials) rememberCredentials.value = true;
  }
}

async function restoreAndCheck() {
  login.value = { state: "checking", title: "", error: "" };
  const result = await run("恢复登录会话", () => api.restoreAuth());
  if (!result) {
    login.value = { state: "no", title: "", error: message.value };
    await loadVaultStatus();
    return;
  }
  login.value = {
    state: result.loggedIn ? "yes" : "no",
    title: result.title || "",
    error: result.error || "",
  };
  if (result.cookieSaveError) message.value = `登录成功，但 Cookie 加密保存失败：${result.cookieSaveError}`;
  else if (result.loggedIn) message.value = "已恢复登录会话。";
  else if (result.restored > 0) message.value = "加密 Cookie 已恢复，但会话已失效，请重新登录。";
  await loadVaultStatus();
}

async function openLogin() {
  const result = await run("打开官方登录", () => api.openLogin());
  if (result === null) return;
  message.value = "已打开官方登录页；请手动扫码或输入账密。";
}

async function checkLogin() {
  login.value = { state: "checking", title: "", error: "" };
  const result = await run("检查登录", () => api.checkLogin());
  if (!result) {
    login.value = { state: "no", title: "", error: message.value };
    return;
  }
  login.value = {
    state: result.loggedIn ? "yes" : "no",
    title: result.title || "",
    error: result.error || "",
  };
  if (result.loggedIn) {
    message.value = `已登录；加密保存 Cookie ${result.cookieSaved || 0} 条。`;
  } else {
    message.value = result.error || "未登录，或会话已失效。";
  }
  await loadVaultStatus();
}

async function toggleRemember() {
  if (!rememberCredentials.value && hasCredentials.value) {
    const result = await run("删除加密账密", () => api.clearCredentials());
    if (result?.ok) {
      hasCredentials.value = false;
      username.value = "";
      password.value = "";
      message.value = "已删除本地加密账密。";
      await loadVaultStatus();
    }
  }
}

async function saveCredentials() {
  if (!username.value.trim() || !password.value) {
    message.value = "账号和密码不能为空。";
    return;
  }
  if (!vault.value.encryptionAvailable) {
    message.value = "系统加密不可用，不能保存账密。";
    return;
  }
  const confirmed = window.confirm(
    "保存加密账密只用于官方登录页自动填充，风险高于只保存 Cookie；可能仍遇到验证码/设备确认。继续？",
  );
  if (!confirmed) return;
  const result = await run("保存加密账密", () => api.saveCredentials(username.value, password.value));
  if (result?.ok) {
    hasCredentials.value = true;
    rememberCredentials.value = true;
    password.value = "";
    message.value = "加密账密已保存（仅本机当前 Windows 用户可解密）。";
    await loadVaultStatus();
  } else if (result?.error) {
    message.value = result.error;
  }
}

async function clearSession() {
  if (!window.confirm("清除当前登录会话（加密 Cookie 仓保留，下次启动仍可能恢复）。继续？")) return;
  const result = await run("清除当前会话", () => api.clearSession());
  if (result?.ok) {
    login.value = { state: "no", title: "", error: "" };
    message.value = "当前会话已清除；加密 Cookie 仓仍保留。";
  } else if (result?.error) {
    message.value = result.error;
  }
}

async function saveReadLimits() {
  const perCourse = Math.max(1, Math.min(500, Number(maxWorksPerCourse.value) || 50));
  const total = Math.max(100, Math.min(5000, Number(maxWorksTotal.value) || 300));
  maxWorksPerCourse.value = perCourse;
  maxWorksTotal.value = total;
  await api.setSetting("maxWorksPerCourse", perCourse);
  await api.setSetting("maxWorksTotal", total);
  message.value = `读取限制已保存：每课程 ${perCourse} 条，全局保留 ${total} 条。`;
}

async function deleteVault() {
  if (!window.confirm("删除加密 Cookie 和账密，并清除当前会话？此操作不可撤销。")) return;
  const result = await run("删除加密仓", () => api.deleteVault());
  if (result?.ok) {
    login.value = { state: "no", title: "", error: "" };
    hasCredentials.value = false;
    rememberCredentials.value = false;
    message.value = "加密仓和当前会话已删除。";
    await loadVaultStatus();
  } else if (result?.error) {
    message.value = result.error;
  }
}

onMounted(async () => {
  if (typeof api.onAuthChanged === "function") {
    unsubscribeAuth = api.onAuthChanged((payload) => {
      handleAuthChanged(payload);
    });
  }
  const perCourse = await api.getSetting("maxWorksPerCourse");
  const total = await api.getSetting("maxWorksTotal");
  maxWorksPerCourse.value = Number(perCourse) > 0 ? Number(perCourse) : 50;
  maxWorksTotal.value = Number(total) > 0 ? Number(total) : 300;
  await loadVaultStatus();
  await restoreAndCheck();
});

onBeforeUnmount(() => {
  if (typeof unsubscribeAuth === "function") unsubscribeAuth();
  unsubscribeAuth = null;
});
</script>

<template>
  <section class="view">
    <header class="view-head">
      <h1>设置</h1>
    </header>

    <p v-if="message" class="message">{{ message }}</p>

    <div class="settings-grid">
      <DesktopWidgetSettings />
      <VisibilitySettings />
      <AppearanceSettings />

      <article class="panel auth-panel">
        <div class="panel-head">
          <h2>登录与会话</h2>
          <span class="status-pill" :class="login.state">{{ loginLabel() }}</span>
        </div>
        <p class="muted">
          在官方登录页扫码或输入账密；成功后 Cookie 用系统加密保存在本机。
          应用启动时尝试恢复；过期后需要重新登录。
        </p>
        <div class="login-actions">
          <button class="btn primary" :disabled="Boolean(busy)" @click="openLogin">打开官方登录</button>
          <button class="btn" :disabled="Boolean(busy)" @click="checkLogin">检查登录</button>
        </div>
        <p v-if="login.title" class="hint">当前页面：{{ login.title }}</p>
        <p v-if="login.error" class="hint bad">{{ login.error }}</p>

        <div class="vault-box">
          <div><span>加密 Cookie</span><strong>{{ vault.hasCookies ? "已保存" : "未保存" }}</strong></div>
          <div><span>加密账密</span><strong>{{ vault.hasCredentials ? "已保存" : "未保存" }}</strong></div>
          <div><span>系统加密</span><strong>{{ vault.encryptionAvailable ? "可用" : "不可用" }}</strong></div>
        </div>
        <p v-if="vault.loadError" class="hint bad">{{ vault.loadError }}</p>
      </article>

      <article class="panel">
        <h2>可选加密账密</h2>
        <p class="muted">
          默认关闭。仅在官方登录页自动填充，不上传、不写入日志；可能仍遇到验证码或设备确认。
        </p>
        <label class="check">
          <input v-model="rememberCredentials" type="checkbox" :disabled="Boolean(busy)" @change="toggleRemember" />
          保存加密账密（高风险，默认关闭）
        </label>
        <div v-if="rememberCredentials && !hasCredentials" class="form-grid">
          <label class="field">
            <span>账号</span>
            <input v-model="username" autocomplete="username" :disabled="Boolean(busy)" />
          </label>
          <label class="field">
            <span>密码</span>
            <input v-model="password" type="password" autocomplete="current-password" :disabled="Boolean(busy)" />
          </label>
          <button class="btn" :disabled="Boolean(busy) || !vault.encryptionAvailable" @click="saveCredentials">
            保存加密账密
          </button>
        </div>
        <p v-else-if="hasCredentials" class="hint">
          已保存加密账密；打开官方登录页时会尝试自动填充。取消勾选可删除。
        </p>
      </article>

      <article class="panel">
        <h2>清除与会话</h2>
        <p class="muted">清除当前会话不会删除加密仓；删除加密仓会同时清除 Cookie 和账密。</p>
        <div class="stack-buttons">
          <button class="btn" :disabled="Boolean(busy)" @click="clearSession">清除当前会话</button>
          <button class="btn danger" :disabled="Boolean(busy)" @click="deleteVault">删除加密仓</button>
        </div>
      </article>

      <article class="panel">
        <h2>读取限制</h2>
        <div class="form-grid">
          <label class="field">
            <span>每门课程最多读取</span>
            <input v-model.number="maxWorksPerCourse" type="number" min="1" max="500" :disabled="Boolean(busy)" />
          </label>
          <label class="field">
            <span>全局本地保留</span>
            <input v-model.number="maxWorksTotal" type="number" min="100" max="5000" :disabled="Boolean(busy)" />
          </label>
          <button class="btn" :disabled="Boolean(busy)" @click="saveReadLimits">保存读取限制</button>
        </div>
        <p class="hint">
          先保存所有未完成（含待批阅）；超出时只淘汰最旧的已完成，仅本地，日志记录。未完成超过全局上限时保留全部并提示。
        </p>
      </article>
    </div>
  </section>
</template>
