const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  const root = path.resolve(__dirname, "..");
  const srcModules = path.join(root, ".next", "standalone", "node_modules");
  if (!fs.existsSync(srcModules)) {
    throw new Error("Missing .next/standalone/node_modules — run npm run electron:prepare first.");
  }

  const productName = context.packager.appInfo.productFilename;
  const standaloneDir =
    context.electronPlatformName === "darwin"
      ? path.join(context.appOutDir, `${productName}.app`, "Contents", "Resources", "standalone")
      : path.join(context.appOutDir, "resources", "standalone");

  const dstModules = path.join(standaloneDir, "node_modules");
  fs.mkdirSync(standaloneDir, { recursive: true });
  fs.rmSync(dstModules, { recursive: true, force: true });
  fs.cpSync(srcModules, dstModules, { recursive: true });
  console.log(`[afterPack] Bundled standalone node_modules into ${dstModules}`);
};
