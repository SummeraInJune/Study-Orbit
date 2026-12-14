const fs = require("node:fs");
const path = require("node:path");
const { safeStorage } = require("electron");

const VAULT_VERSION = 1;

function atomicWrite(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tempPath, data, "utf8");
    try {
      fs.renameSync(tempPath, filePath);
    } catch (renameError) {
      if (!fs.existsSync(filePath)) throw renameError;
      fs.copyFileSync(tempPath, filePath);
      fs.rmSync(tempPath, { force: true });
    }
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup errors.
    }
    throw error;
  }
}

function cookieUrl(cookie) {
  const domain = String(cookie.domain || "").replace(/^\./, "");
  const protocol = cookie.secure ? "https" : "http";
  return `${protocol}://${domain}${cookie.path || "/"}`;
}

class AuthVault {
  constructor(filePath) {
    this.filePath = filePath;
    this.loadError = null;
  }

  canEncrypt() {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  readRaw() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!parsed || typeof parsed !== "object") return null;
      return parsed;
    } catch (error) {
      if (error.code !== "ENOENT") this.loadError = `登录仓读取失败：${error.message}`;
      return null;
    }
  }

  status() {
    const raw = this.readRaw();
    return {
      exists: Boolean(raw),
      hasCookies: Boolean(raw && raw.cookies),
      hasCredentials: Boolean(raw && raw.credentials),
      encryptionAvailable: this.canEncrypt(),
      loadError: this.loadError,
    };
  }

  encryptJson(value) {
    if (!this.canEncrypt()) throw new Error("系统加密不可用，无法保存敏感信息");
    return safeStorage.encryptString(JSON.stringify(value)).toString("base64");
  }

  decryptJson(value) {
    if (!value || !this.canEncrypt()) return null;
    try {
      const text = safeStorage.decryptString(Buffer.from(String(value), "base64"));
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  write(patch) {
    const raw = this.readRaw() || {};
    const next = { ...raw, ...patch, version: VAULT_VERSION, updatedAt: new Date().toISOString() };
    atomicWrite(this.filePath, JSON.stringify(next, null, 2));
  }

  saveCookies(cookies) {
    const list = (cookies || [])
      .filter((cookie) => cookie && cookie.domain && /chaoxing\.(com|cn)$/i.test(String(cookie.domain).replace(/^\./, "")))
      .map((cookie) => ({
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        expirationDate: cookie.expirationDate,
      }));
    this.write({ cookies: this.encryptJson(list) });
    return list.length;
  }

  loadCookies() {
    const raw = this.readRaw();
    if (!raw || !raw.cookies) return [];
    const list = this.decryptJson(raw.cookies);
    return Array.isArray(list) ? list : [];
  }

  saveCredentials(username, password) {
    if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password) {
      throw new Error("账号和密码不能为空");
    }
    this.write({ credentials: this.encryptJson({ username: username.trim(), password }) });
    return true;
  }

  loadCredentials() {
    const raw = this.readRaw();
    if (!raw || !raw.credentials) return null;
    const value = this.decryptJson(raw.credentials);
    return value && typeof value.username === "string" && typeof value.password === "string" ? value : null;
  }

  clearCredentials() {
    const raw = this.readRaw();
    if (!raw) return true;
    const next = { ...raw };
    delete next.credentials;
    atomicWrite(this.filePath, JSON.stringify(next, null, 2));
    return true;
  }

  clear() {
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch {
      // Ignore missing file.
    }
    return true;
  }
}

module.exports = { AuthVault, cookieUrl };
