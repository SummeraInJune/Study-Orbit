const pkg = require("./package.json");
const releaseVersion = pkg.displayVersion || pkg.version;
const { signUnsignedBinaries } = require("./scripts/sign-win-binaries.cjs");

module.exports = {
  ...pkg.build,
  // electron-builder requires a three-part semver in package.json. The
  // user-facing/build version can still be four-part for Windows resources.
  extraMetadata: { ...(pkg.build.extraMetadata || {}), version: releaseVersion },
  buildVersion: releaseVersion,
  async afterPack(context) {
    // electron-builder signs the app executable, installer helpers and
    // uninstaller, but not bundled native addons or Electron DLLs. Sign every
    // remaining PE file before the NSIS installer is assembled.
    signUnsignedBinaries(context.appOutDir, {
      thumbprint: process.env.XXT_SIGN_CERT_SHA1,
      timestampUrl: process.env.XXT_TIMESTAMP_URL,
      skipRootExe: true,
    });
  },
  win: {
    ...pkg.build.win,
    signtoolOptions: {
      certificateSubjectName: "xxtassistant-selfsigned",
      signingHashAlgorithms: ["sha256"],
      rfc3161TimeStampServer: "http://timestamp.digicert.com",
    },
  },
};
