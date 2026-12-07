import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(testDirectory, "../..");
const modules = ["index.js", "geometry.js", "angular-index.js", "visibility.js", "cache.js"];

test("cópia embarcada no ATLAS corresponde exatamente à fonte do CartographicCore", async () => {
  for (const moduleName of modules) {
    const source = await readFile(resolve(repositoryRoot, "CartographicCore/src", moduleName), "utf8");
    const bundled = await readFile(resolve(repositoryRoot,
      "CriadorDeMapas/wwwroot/vendor/cartographic-core", moduleName), "utf8");
    assert.equal(bundled, source, `Módulo divergente: ${moduleName}. Execute npm run sync:atlas.`);
  }
});
