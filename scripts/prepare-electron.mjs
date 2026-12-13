import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
execSync("npm run build", { cwd: root, stdio: "inherit" });

const staticSrc = path.join(root, ".next", "static");
const staticDst = path.join(root, ".next", "standalone", ".next", "static");
fs.rmSync(staticDst, { recursive: true, force: true });
fs.cpSync(staticSrc, staticDst, { recursive: true });
const publicSrc = path.join(root, "public");
const publicDst = path.join(root, ".next", "standalone", "public");
if (fs.existsSync(publicSrc)) {
  fs.rmSync(publicDst, { recursive: true, force: true });
  fs.cpSync(publicSrc, publicDst, { recursive: true });
}
console.log("Prepared Next standalone static bundle for Electron.");
