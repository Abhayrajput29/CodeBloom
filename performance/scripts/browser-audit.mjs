#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "performance/configs/benchmark.config.json"), "utf8"));
const BASE_URL = `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`;
const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const argv = process.argv.slice(2);
const outIdx = argv.indexOf("--out");
const outFile = path.resolve(ROOT, outIdx !== -1 && argv[outIdx + 1] ? argv[outIdx + 1] : "performance/reports/browser-audit.json");

async function measureRoute(page, routePath) {
  const failedRequests = [];
  const apiRequests = [];

  const onResponse = (res) => {
    const url = res.url();
    if (url.includes("/api/")) apiRequests.push({ url: url.replace(BASE_URL, ""), status: res.status() });
    if (res.status() >= 400 && !url.includes("favicon")) {
      failedRequests.push({ url: url.replace(BASE_URL, ""), status: res.status() });
    }
  };
  page.on("response", onResponse);

  const navStart = performance.now();
  await page.goto(`${BASE_URL}${routePath}`, { waitUntil: "load", timeout: 20000 });
  await page.waitForTimeout(900);
  const wallLoadMs = performance.now() - navStart;

  const vitals = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const paints = performance.getEntriesByType("paint");
    const fcp = paints.find((p) => p.name === "first-contentful-paint")?.startTime ?? null;
    const lcp = window.__cbLcp ?? null;
    const cls = window.__cbCls ?? 0;

    const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
    return {
      ttfbMs: nav ? Math.round(nav.responseStart * 100) / 100 : null,
      domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd * 100) / 100 : null,
      loadEventMs: nav ? Math.round(nav.loadEventEnd * 100) / 100 : null,
      fcpMs: fcp !== null ? Math.round(fcp * 100) / 100 : null,
      lcpMs: lcp !== null ? Math.round(lcp * 100) / 100 : null,
      cls: Math.round(cls * 10000) / 10000,
      horizontalOverflowPx: overflowPx,
      domNodes: document.getElementsByTagName("*").length,
    };
  });

  // Duplicate API call detection
  const apiCounts = {};
  for (const r of apiRequests) {
    apiCounts[r.url] = (apiCounts[r.url] || 0) + 1;
  }
  const duplicateApis = Object.entries(apiCounts).filter(([, c]) => c > 1).map(([url, count]) => ({ url, count }));

  page.off("response", onResponse);

  return {
    route: routePath,
    wallLoadMs: Math.round(wallLoadMs * 100) / 100,
    ...vitals,
    apiCalls: apiRequests.length,
    duplicateApis,
    failedRequests,
  };
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome not found at ${CHROME_PATH}`);
  }

  const manifest = JSON.parse(fs.readFileSync(CONFIG.staging.manifestPath, "utf8"));
  const testUser = manifest.users[0];
  const jwtValue = testUser.cookie.replace("codebloom_session=", "");

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu-vsync"],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    // 1. Desktop (1440x900) Core Web Vitals & Journey Audit
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([
      {
        name: "codebloom_session",
        value: jwtValue,
        domain: CONFIG.staging.appHost,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await context.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // Inject LCP & CLS observers before every page load
    await page.addInitScript(() => {
      try {
        window.__cbLcp = null;
        window.__cbCls = 0;
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          if (entries.length) window.__cbLcp = entries[entries.length - 1].startTime;
        }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (!e.hadRecentInput) window.__cbCls += e.value || 0;
          }
        }).observe({ type: "layout-shift", buffered: true });
      } catch {
        // ignore
      }
    });

    const routeReports = [];
    const routes = [
      "/",
      "/dashboard",
      "/explore",
      `/projects/${manifest.projects[0].slug}`,
      "/messages",
      "/notifications",
      "/communities",
      "/settings",
      "/publish",
    ];
    for (const r of routes) {
      routeReports.push(await measureRoute(page, r));
    }

    // Measure interactive INP-style UI latency (clicking filter tabs + upvoting on /dashboard)
    await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "load" });
    await page.waitForTimeout(600);
    const tabClickMs = await page.evaluate(() => {
      return new Promise((resolve) => {
        const btn = [...document.querySelectorAll(".tabs button")].find((b) => b.textContent?.trim() === "Hot");
        if (!btn) return resolve(null);
        const start = performance.now();
        btn.click();
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(Math.round((performance.now() - start) * 100) / 100)));
      });
    });

    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const cdpMetrics = await cdp.send("Performance.getMetrics");
    const jsHeapBytes = cdpMetrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;

    // 2. Responsive Layout Checks across Laptop, Tablet, Mobile
    const viewports = [
      { name: "desktop", width: 1440, height: 900 },
      { name: "laptop", width: 1280, height: 800 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "mobile", width: 375, height: 812 },
    ];
    const responsiveResults = [];
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "load" });
      await page.waitForTimeout(450);
      const dashOverflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
      await page.goto(`${BASE_URL}/messages`, { waitUntil: "load" });
      await page.waitForTimeout(450);
      const msgOverflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
      responsiveResults.push({ ...vp, dashboardOverflowPx: dashOverflow, messagesOverflowPx: msgOverflow });
    }

    // 3. Slow Mobile 3G Network Throttling Simulation
    await page.setViewportSize({ width: 375, height: 812 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: (750 * 1024) / 8,
      uploadThroughput: (250 * 1024) / 8,
      latency: 150,
    });
    const slow3gDashboard = await measureRoute(page, "/dashboard");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: -1,
      uploadThroughput: -1,
      latency: 0,
    });

    await context.close();

    const report = {
      generatedAt: new Date().toISOString(),
      routes: routeReports,
      tabInteractionPaintMs: tabClickMs,
      jsHeapUsedMb: Math.round((jsHeapBytes / (1024 * 1024)) * 100) / 100,
      responsive: responsiveResults,
      slowMobile3gDashboard: slow3gDashboard,
      consoleErrors,
      pageErrors,
    };

    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
