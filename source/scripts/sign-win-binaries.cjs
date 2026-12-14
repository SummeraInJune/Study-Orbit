// Sign every PE file in a packaged Windows app directory with the project's
// self-signed code-signing certificate. Files that already verify are skipped
// (for example Electron's Microsoft-signed d3dcompiler_47.dll).
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_THUMBPRINT = "00BAB97C419F845872DBD0D6A041A665E057E0BE";
const DEFAULT_TSA = "http://timestamp.digicert.com";

function collectPeFiles(root) {
  const result = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (/\.(exe|dll|node)$/i.test(entry.name)) result.push(full);
    }
  };
  visit(root);
  return result.sort();
}

function verifies(file, signtool) {
  try {
    execFileSync(signtool, ["verify", "/pa", "/q", file], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function signUnsignedBinaries(root, options = {}) {
  const signtool = options.signtool
    || process.env.SIGNTOOL_PATH
    || "C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.26100.0\\x64\\signtool.exe";
  if (!fs.existsSync(signtool)) {
    throw new Error(`signtool 不存在：${signtool}`);
  }
  const thumbprint = options.thumbprint || process.env.XXT_SIGN_CERT_SHA1 || DEFAULT_THUMBPRINT;
  const timestampUrl = options.timestampUrl || process.env.XXT_TIMESTAMP_URL || DEFAULT_TSA;
  // electron-builder edits resources and signs the root application exe after
  // afterPack; signing it here would make pe-library refuse to edit it.
  const skipRootExe = options.skipRootExe === true;
  const files = collectPeFiles(root);
  const signed = [];
  const skipped = [];
  for (const file of files) {
    if (skipRootExe && path.dirname(file) === root && /\.exe$/i.test(file)) {
      skipped.push(file);
      continue;
    }
    if (verifies(file, signtool)) {
      skipped.push(file);
      continue;
    }
    execFileSync(signtool, [
      "sign",
      "/fd", "SHA256",
      "/td", "SHA256",
      "/tr", timestampUrl,
      "/sha1", thumbprint,
      file,
    ], { stdio: "inherit" });
    if (!verifies(file, signtool)) {
      throw new Error(`签名后验签失败：${file}`);
    }
    signed.push(file);
  }
  console.log(`[sign-win-binaries] signed=${signed.length} skipped=${skipped.length} root=${root}`);
  for (const file of signed) console.log(`[sign-win-binaries] signed ${path.relative(root, file)}`);
  return { signed, skipped };
}

module.exports = { signUnsignedBinaries, collectPeFiles };
