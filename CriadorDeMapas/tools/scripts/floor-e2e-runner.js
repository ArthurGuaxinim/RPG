import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const root = resolve(".");
const outputDir = resolve(root, "tools", "e2e-results");
const reportJson = resolve(outputDir, "floor-e2e.json");
const reportMarkdown = resolve(outputDir, "floor-e2e.md");
const screenshotDir = resolve(outputDir, "screenshots");
const port = 5186;
const baseUrl = `http://127.0.0.1:${port}`;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const node = resolve(root, "tools", "node", "node.exe");

mkdirSync(outputDir, { recursive: true });
mkdirSync(screenshotDir, { recursive: true });

const server = spawn(node, [resolve(root, "tools", "scripts", "local-test-server.js")], {
  cwd: root,
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"]
});
const serverLog = createWriteStream(resolve(outputDir, "server.log"), { flags: "w" });
server.stdout.pipe(serverLog);
server.stderr.pipe(serverLog);

const results = [];
let browser;
let context;
let page;
const consoleErrors = [];

function snapshotResult(name, passed, details = "") {
  results.push({ name, passed, details, at: new Date().toISOString() });
  const prefix = passed ? "[PASS]" : "[FAIL]";
  console.log(`${prefix} ${name}${details ? ` — ${details}` : ""}`);
}

async function waitForServer(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  throw new Error(`Servidor E2E não ficou disponível em ${baseUrl}`);
}

async function diagnostic() {
  return page.evaluate(() => window.AtlasE2EDiagnostics?.get());
}

async function capture(name) {
  const path = resolve(screenshotDir, `${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`);
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function waitForSave() {
  await page.evaluate(() => window.AtlasE2EDiagnostics?.waitForSaved(15_000));
}

async function createMap(name) {
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.AtlasE2EDiagnostics?.get().databaseReady &&
    document.querySelector("#create-map-form button[type='submit']"),
  null, { timeout: 10_000 });
  await page.waitForTimeout(100);
  await page.locator("#create-map-name").fill(name);
  await page.locator("#create-map-width").fill("640");
  await page.locator("#create-map-height").fill("480");
  const before = await diagnostic();
  await page.locator("#create-map-form").evaluate(form =>
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await page.waitForTimeout(1500);
  const status = await page.locator("#home-project-status").textContent();
  const after = await diagnostic();
  const persistedNames = await page.evaluate(async () => {
    const request = indexedDB.open("atlas-rpg-map-studio", 3);
    return await new Promise(resolveResult => {
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction("projects", "readonly");
        const getAll = transaction.objectStore("projects").getAll();
        getAll.onsuccess = () => resolveResult(getAll.result.map(project => project.name));
        getAll.onerror = () => resolveResult([]);
      };
      request.onerror = () => resolveResult([]);
    });
  });
  const moduleRequests = await page.evaluate(() =>
    performance.getEntriesByType("resource").map(entry => entry.name).filter(name =>
      name.endsWith(".js") || name.endsWith(".css")));
  if (await page.locator("#editor-shell").isHidden()) {
    throw new Error(`O formulário não abriu o editor. Status: ${status}. Antes: ${before?.project?.name}; depois: ${after?.project?.name}; persistidos: ${persistedNames.join("|")}; console: ${consoleErrors.join("|")}; recursos: ${moduleRequests.join("|")}`);
  }
  await page.waitForFunction(() => window.AtlasE2EDiagnostics?.get().project.name, null,
    { timeout: 15_000 }).catch(async () => {
      throw new Error(`Falha ao entrar no editor após criar mapa. Status: ${status}`);
    });
}

async function createFloor(name) {
  await page.locator("#add-floor").click();
  await waitForSave();
  if (name) {
    await page.locator('[data-testid="rename-floor"]').click();
    await page.locator("#floor-name-input").fill(name);
    await page.locator("#floor-dialog-confirm").click();
  }
  await waitForSave();
}

async function run() {
  await waitForServer();
  browser = await chromium.launch({
    headless: false,
    executablePath: edge,
    args: ["--no-first-run", "--no-default-browser-check"]
  });
  context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1280, height: 900 }
  });
  await context.clearCookies();
  page = await context.newPage();
  page.on("console", message => {
    if (message.type() === "error") {
      if (/favicon\.ico|404 \(not found\)/i.test(message.text())) return;
      consoleErrors.push(message.text());
      results.push({
      name: "console-error",
      passed: false,
      details: message.text(),
      at: new Date().toISOString()
      });
    }
  });
  page.on("pageerror", error => results.push({
    name: "page-error",
    passed: false,
    details: error.message,
    at: new Date().toISOString()
  }));

  try {
    await createMap("ATLAS E2E Ferramenta 7");
    const initial = await diagnostic();
    snapshotResult("Fixture inicial", initial.project.floors.length === 1 &&
      initial.project.layers.length === 6,
    `andars=${initial.project.floors.length}, camadas=${initial.project.layers.length}`);

    await createFloor("Mezanino");
    let state = await diagnostic();
    snapshotResult("Criar andar pela UI", state.project.floors.length === 2 &&
      state.project.floors.some(floor => floor.name === "Mezanino"),
    `andar ativo=${state.activeFloorId}`);

    await page.locator('[data-testid="undo"]').click();
    await page.locator('[data-testid="undo"]').click();
    state = await diagnostic();
    snapshotResult("Undo da criação/renomeação", state.project.floors.length === 1,
    `andars=${state.project.floors.length}`);
    await page.locator('[data-testid="redo"]').click();
    await page.locator('[data-testid="redo"]').click();
    state = await diagnostic();
    snapshotResult("Redo da criação/renomeação", state.project.floors.length === 2 &&
      state.project.floors.some(floor => floor.name === "Mezanino"),
    `andars=${state.project.floors.length}`);

    await page.locator('[data-testid="toggle-floor-visibility"]').click();
    await waitForSave();
    state = await diagnostic();
    const activeFloor = state.project.floors.find(floor => floor.id === state.activeFloorId);
    snapshotResult("Ocultar andar ativo com fallback", Boolean(activeFloor?.visible),
    `andar ativo=${activeFloor?.name ?? "nenhum"}`);

    const activeHidden = state.project.floors.find(floor => !floor.visible);
    if (activeHidden) {
      await page.locator("#active-floor").selectOption(activeHidden.id);
    }
    await page.locator('[data-testid="toggle-floor-visibility"]').click();
    await waitForSave();
    await page.locator('[data-testid="duplicate-floor"]').click();
    await page.locator("#floor-dialog-confirm").click();
    await waitForSave();
    state = await diagnostic();
    snapshotResult("Duplicar andar pela UI", state.project.floors.length === 3 &&
      state.project.layers.filter(layer => layer.floorId === state.activeFloorId).length === 6,
    `andars=${state.project.floors.length}`);

    await page.locator('[data-testid="undo"]').click();
    state = await diagnostic();
    snapshotResult("Undo da duplicação", state.project.floors.length === 2,
    `andars=${state.project.floors.length}`);
    await page.locator('[data-testid="redo"]').click();
    await waitForSave();

    await page.locator('[data-testid="delete-floor"]').click();
    await page.locator('input[name="floor-removal-mode"][value="move"]').check();
    await page.locator("#floor-dialog-confirm").click();
    await waitForSave();
    state = await diagnostic();
    snapshotResult("Excluir com transferência pela UI", state.project.floors.length === 2,
    `andars=${state.project.floors.length}`);

    await page.locator('[data-testid="undo"]').click();
    state = await diagnostic();
    snapshotResult("Undo da exclusão", state.project.floors.length === 3,
    `andars=${state.project.floors.length}`);
    await page.locator('[data-testid="redo"]').click();

    await page.locator("#return-home").click();
    await page.locator("#unsaved-save").waitFor({ state: "visible", timeout: 2_000 }).catch(() => {});
    if (await page.locator("#unsaved-dialog").isVisible().catch(() => false)) {
      await page.locator("#unsaved-save").click();
    }
    await page.locator("#project-home:not([hidden])").waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#resume-last-project").waitFor({ state: "visible" }).catch(() => {});
    const resumeVisible = await page.locator("#resume-last-project").isVisible().catch(() => false);
    if (resumeVisible) await page.locator("#resume-last-project").click();
    await page.locator("#editor-shell:not([hidden])").waitFor({ timeout: 15_000 });
    state = await diagnostic();
    snapshotResult("Reabertura real do projeto", state.project.floors.length === 2 &&
      state.project.layers.every(layer => layer.floorId === null ||
        state.project.floors.some(floor => floor.id === layer.floorId)),
    `andars=${state.project.floors.length}, camadas=${state.project.layers.length}`);

    await capture("floor-e2e-final");
  } catch (error) {
    snapshotResult("Execução E2E", false, error.message);
    await capture("floor-e2e-failure").catch(() => {});
  } finally {
    await context?.close();
    await browser?.close();
  }
}

async function finish() {
  const passed = results.filter(result => result.passed).length;
  const failed = results.filter(result => !result.passed).length;
  const report = {
    name: "ATLAS E2E — Ferramenta 7",
    baseUrl,
    browser: "Microsoft Edge",
    passed,
    failed,
    total: results.length,
    results
  };
  writeFileSync(reportJson, JSON.stringify(report, null, 2));
  const lines = [
    "# ATLAS E2E — Ferramenta 7",
    "",
    `- Origem: \`${baseUrl}\``,
    `- Navegador: Microsoft Edge`,
    `- Aprovados: ${passed}`,
    `- Falhas: ${failed}`,
    `- Total: ${results.length}`,
    "",
    ...results.map(result => `- ${result.passed ? "PASS" : "FAIL"} ${result.name}${result.details ? ` — ${result.details}` : ""}`)
  ];
  writeFileSync(reportMarkdown, `${lines.join("\n")}\n`);
  console.log(`Relatório JSON: ${reportJson}`);
  console.log(`Relatório Markdown: ${reportMarkdown}`);
  server.kill();
  await new Promise(resolveWait => server.once("exit", resolveWait));
  process.exitCode = failed ? 1 : 0;
}

run().then(finish).catch(async error => {
  snapshotResult("Inicialização", false, error.message);
  await finish();
});
