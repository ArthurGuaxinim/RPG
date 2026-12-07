import { mkdir, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const sourceDirectory = fileURLToPath(new URL("../src/", import.meta.url));
const targetDirectory = resolve(dirname(fileURLToPath(import.meta.url)),
  "../../CriadorDeMapas/wwwroot/vendor/cartographic-core");
const modules = ["index.js", "geometry.js", "angular-index.js", "visibility.js", "cache.js"];

await mkdir(targetDirectory, { recursive: true });
for (const moduleName of modules) {
  await copyFile(resolve(sourceDirectory, moduleName), resolve(targetDirectory, moduleName));
}
process.stdout.write(`CartographicCore sincronizado com ATLAS ( ${modules.length} módulos ).\\n`);
