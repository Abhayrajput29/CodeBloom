#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import https from "node:https";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";

function parseArgs(argv) {
  const args = {
    baseUrl: "https://codebloom-six.vercel.app",
    out: "performance/reports/vercel-prod-audit.json",
    chromePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key.startsWith("--") && i + 1 < argv.length) {
      args[key.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function round(val, digits = 2) {
  if (!Number.isFinite(val)) return 0;
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarizeLatencies(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    minMs: round(sorted[0] ?? 0),
    avgMs: round(sorted.length ? sum / sorted.length : 0),
    p50Ms: round(percentile(sorted, 50)),
    p90Ms: round(percentile(sorted, 90)),
    p95Ms: round(percentile(sorted, 95)),
    p99Ms: round(percentile(sorted, 99)),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
  };
}

function httpRequest(agent, urlString, options = {}) {
  const url = new URL(urlString);
  const method = options.method || "GET";
  const headers = {
    "user-agent": "CodeBloom-Prod-Audit/1.0",
    ...(options.headers || {}),
  };
  const body = options.body ?? null;
  if (body !== null && !headers["content-length"]) {
    headers["content-length"] = Buffer.byteLength(body);
  }
  const timeoutMs = options.timeoutMs ?? 12000;

  return new Promise((resolve) => {
    const started = performance.now();
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method,
        headers,
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const latencyMs = performance.now() - started;
          const buf = Buffer.concat(chunks);
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 400,
            status: res.statusCode ?? 0,
            latencyMs,
            bytes: buf.length,
            headers: res.headers,
            bodyText: options.keepBody ? buf.toString("utf8") : undefined,
            error: null,
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Request timeout"));
    });

    req.on("error", (err) => {
      resolve({
        ok: false,
        status: 0,
        latencyMs: performance.now() - started,
        bytes: 0,
        headers: {},
        bodyText: undefined,
        error: err.message || String(err),
      });
    });

    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

async function runSecurityAndHeadersAudit(baseUrl, targetProject, agent) {
  const [homeRes, healthRes] = await Promise.all([
    httpRequest(agent, `${baseUrl}/`, { keepBody: false }),
    httpRequest(agent, `${baseUrl}/api/health`, { keepBody: true }),
  ]);

  let healthJson = null;
  try {
    healthJson = JSON.parse(healthRes.bodyText || "{}");
  } catch {
    healthJson = { parseError: true };
  }

  const expectedHeaders = [
    "strict-transport-security",
    "x-frame-options",
    "x-content-type-options",
    "referrer-policy",
    "permissions-policy",
    "x-permitted-cross-domain-policies",
    "x-dns-prefetch-control",
  ];

  const securityHeaders = {};
  for (const h of expectedHeaders) {
    securityHeaders[h] = {
      home: homeRes.headers[h] ?? null,
      apiHealth: healthRes.headers[h] ?? null,
      presentOnBoth: Boolean(homeRes.headers[h] && healthRes.headers[h]),
    };
  }

  const probes = [];
  const addProbe = async (name, url, opts, validator) => {
    const res = await httpRequest(false, url, { keepBody: true, timeoutMs: 15000, ...opts });
    let json = null;
    try {
      json = JSON.parse(res.bodyText || "{}");
    } catch {
      json = null;
    }
    const passed = validator(res, json);
    probes.push({
      name,
      method: opts?.method || "GET",
      path: url.replace(baseUrl, ""),
      status: res.status,
      latencyMs: round(res.latencyMs),
      passed,
      error: res.error,
      responseSample: res.bodyText ? res.bodyText.slice(0, 180) : null,
    });
  };

  const sampleCreator = encodeURIComponent(String(targetProject?.handle || "probe_user").replace(/^@/, ""));

  // Unauthenticated access checks (zero mutations)
  await addProbe("unauth_feed_denied", `${baseUrl}/api/feed`, {}, (r) => r.status === 401);
  await addProbe("unauth_profile_denied", `${baseUrl}/api/profile`, {}, (r) => r.status === 401);
  await addProbe("unauth_social_denied", `${baseUrl}/api/social?creator=${sampleCreator}`, {}, (r) => r.status === 401);
  await addProbe(
    "unauth_messages_get_safe_empty",
    `${baseUrl}/api/messages`,
    {},
    (r, j) => r.status === 200 && Array.isArray(j?.conversations) && j.conversations.length === 0
  );
  await addProbe(
    "unauth_messages_post_denied",
    `${baseUrl}/api/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: JSON.stringify({ recipient: "amira", text: "unauth-probe" }),
    },
    (r) => r.status === 401
  );
  await addProbe(
    "unauth_notifications_patch_denied",
    `${baseUrl}/api/notifications`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: JSON.stringify({ all: true }),
    },
    (r) => r.status === 401
  );
  await addProbe(
    "unauth_create_project_denied",
    `${baseUrl}/api/projects`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
      },
      body: JSON.stringify({ title: "NonExistentProbe" }),
    },
    (r) => r.status === 401
  );
  await addProbe(
    "forged_session_cookie_denied",
    `${baseUrl}/api/profile`,
    {
      headers: {
        cookie: "codebloom_session=forged.invalid.jwt.token",
      },
    },
    (r) => r.status === 401
  );
  await addProbe(
    "production_demo_login_disabled",
    `${baseUrl}/api/auth/login`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
      },
      body: JSON.stringify({ email: "demo@codebloom.dev", password: "demo123" }),
    },
    (r) => r.status === 401
  );
  await addProbe(
    "cross_origin_csrf_projects_post_blocked",
    `${baseUrl}/api/projects`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil-attacker.example",
      },
      body: JSON.stringify({ title: "CSRFProbe" }),
    },
    (r) => r.status === 403
  );
  await addProbe(
    "cross_origin_csrf_login_blocked",
    `${baseUrl}/api/auth/login`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil-attacker.example",
      },
      body: JSON.stringify({ email: "x@y.com", password: "wrong" }),
    },
    (r) => r.status === 403
  );
  await addProbe(
    "nosqli_login_payload_rejected",
    `${baseUrl}/api/auth/login`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
      },
      body: JSON.stringify({ email: { $ne: null }, password: { $ne: "" } }),
    },
    (r) => r.status >= 400 && r.status < 500
  );
  await addProbe(
    "private_sse_channel_idor_blocked",
    `${baseUrl}/api/realtime?channels=${encodeURIComponent("user:victim-123")}`,
    {},
    (r) => r.status === 403
  );
  await addProbe(
    "malformed_project_slug_handled",
    `${baseUrl}/api/projects/${encodeURIComponent('{"$ne":null}')}`,
    {},
    (r) => r.status === 400 || r.status === 404
  );
  if (targetProject?.slug) {
    await addProbe(
      "public_project_detail_readable",
      `${baseUrl}/api/projects/${encodeURIComponent(targetProject.slug)}`,
      {},
      (r, j) => r.status === 200 && Boolean(j?.project?.slug === targetProject.slug)
    );
  }
  await addProbe(
    "unknown_api_404_clean",
    `${baseUrl}/api/does-not-exist-cb-probe`,
    {},
    (r) => r.status === 404
  );

  return {
    health: {
      status: healthRes.status,
      latencyMs: round(healthRes.latencyMs),
      payload: healthJson,
      xVercelCache: healthRes.headers["x-vercel-cache"] ?? null,
    },
    homeEdgeHeaders: {
      status: homeRes.status,
      latencyMs: round(homeRes.latencyMs),
      xVercelCache: homeRes.headers["x-vercel-cache"] ?? null,
      cacheControl: homeRes.headers["cache-control"] ?? null,
      contentEncoding: homeRes.headers["content-encoding"] ?? null,
      server: homeRes.headers["server"] ?? null,
    },
    securityHeaders,
    probes,
    allSecurityProbesPassed: probes.every((p) => p.passed),
    allSecurityHeadersPresent: Object.values(securityHeaders).every((s) => s.presentOnBoth),
  };
}

async function auditRouteInBrowser(page, baseUrl, routePath, opts = {}) {
  const client = await page.context().newCDPSession(page);
  await client.send("Performance.enable");

  if (opts.slow3g) {
    await client.send("Network.enable");
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: (750 * 1024) / 8,
      uploadThroughput: (250 * 1024) / 8,
      latency: 150,
    });
  } else {
    await client.send("Network.enable");
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: -1,
      uploadThroughput: -1,
      latency: 0,
    });
  }

  const consoleErrors = [];
  const pageErrors = [];
  const requests = [];
  const serverErrors = [];
  const clientErrors4xx = [];
  const abortedOrFailed = [];

  const onConsole = (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  };
  const onPageError = (err) => pageErrors.push(err.message);
  const onRequest = (req) => {
    requests.push({ url: req.url(), type: req.resourceType(), method: req.method() });
  };
  const onResponse = (res) => {
    const status = res.status();
    if (status >= 500) {
      serverErrors.push({ url: res.url(), status });
    } else if (status >= 400) {
      clientErrors4xx.push({ url: res.url(), status });
    }
  };
  const onRequestFailed = (req) => {
    abortedOrFailed.push({
      url: req.url(),
      reason: req.failure()?.errorText || "failed",
    });
  };

  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onRequestFailed);

  const navStart = performance.now();
  let mainStatus = 0;
  try {
    const resp = await page.goto(`${baseUrl}${routePath}`, {
      waitUntil: "load",
      timeout: opts.slow3g ? 35000 : 20000,
    });
    mainStatus = resp?.status() ?? 0;
  } catch (err) {
    pageErrors.push(`goto:${err.message}`);
  }

  await page.waitForTimeout(opts.settleMs ?? 900);
  const totalWallMs = performance.now() - navStart;
  const finalUrl = page.url();

  const perf = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const paints = performance.getEntriesByType("paint");
    const fcpEntry = paints.find((p) => p.name === "first-contentful-paint");
    const resources = performance.getEntriesByType("resource");
    const totalTransferBytes = resources.reduce((sum, r) => sum + (r.transferSize || 0), 0);
    const horizontalOverflow =
      document.documentElement.scrollWidth > window.innerWidth + 1;

    return {
      title: document.title,
      ttfbMs: nav ? Math.round(nav.responseStart - nav.requestStart) : null,
      domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadMs: nav ? Math.round(nav.loadEventEnd) : null,
      fcpMs: fcpEntry ? Math.round(fcpEntry.startTime) : null,
      lcpMs: window.__cbLcp ? Math.round(window.__cbLcp) : null,
      cls: window.__cbCls ? Number(window.__cbCls.toFixed(4)) : 0,
      domNodes: document.querySelectorAll("*").length,
      resourceCount: resources.length,
      totalTransferKb: Math.round(totalTransferBytes / 1024),
      horizontalOverflow,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });

  const cdpMetrics = await client.send("Performance.getMetrics");
  const heapUsed = cdpMetrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value || 0;

  page.off("console", onConsole);
  page.off("pageerror", onPageError);
  page.off("request", onRequest);
  page.off("response", onResponse);
  page.off("requestfailed", onRequestFailed);

  const apiPaths = requests
    .filter((r) => r.url.includes("/api/") && !r.url.includes("/api/realtime"))
    .map((r) => `${r.method} ${r.url}`);
  const dupMap = new Map();
  for (const p of apiPaths) dupMap.set(p, (dupMap.get(p) || 0) + 1);
  const duplicateApis = [...dupMap.entries()]
    .filter(([, count]) => count > 1)
    .map(([endpoint, count]) => ({ endpoint, count }));

  await client.detach();

  return {
    route: routePath,
    finalUrl: finalUrl.replace(baseUrl, "") || "/",
    mainStatus,
    wallMs: Math.round(totalWallMs),
    ...perf,
    jsHeapUsedMb: round(heapUsed / (1024 * 1024)),
    requestCount: requests.length,
    duplicateApis,
    consoleErrorCount: consoleErrors.length,
    consoleErrors,
    pageErrorCount: pageErrors.length,
    pageErrors,
    serverErrorCount: serverErrors.length,
    serverErrors,
    clientError4xxCount: clientErrors4xx.length,
    clientErrors4xx,
    failedRequests: abortedOrFailed.filter((f) => !f.url.includes("/api/realtime")),
  };
}

async function runBrowserAudit(baseUrl, chromePath, targetProject) {
  const browser = await chromium.launch({
    headless: true,
    executablePath: chromePath,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await desktopContext.addInitScript(() => {
    window.__cbLcp = 0;
    window.__cbCls = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          window.__cbLcp = entry.startTime;
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__cbCls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch {
      // ignore
    }
  });

  const page = await desktopContext.newPage();

  const publicRoutes = ["/", "/explore", "/communities", "/login", "/signup"];
  if (targetProject?.slug) {
    publicRoutes.push(`/projects/${targetProject.slug}`);
  }
  if (targetProject?.handle) {
    publicRoutes.push(`/u/${encodeURIComponent(String(targetProject.handle).replace(/^@/, ""))}`);
  }

  const protectedRoutes = ["/dashboard", "/messages", "/notifications", "/settings", "/publish"];

  const publicAudit = [];
  for (const r of publicRoutes) {
    publicAudit.push(await auditRouteInBrowser(page, baseUrl, r));
  }

  const protectedAudit = [];
  for (const r of protectedRoutes) {
    protectedAudit.push(await auditRouteInBrowser(page, baseUrl, r));
  }

  // Verify interactive homepage pixel hero / navigation links without mutating anything
  await page.goto(`${baseUrl}/`, { waitUntil: "load", timeout: 20000 });
  await page.waitForTimeout(1400);
  const homeUi = await page.evaluate(() => {
    const h1 = document.querySelector("h1")?.textContent?.trim() || "";
    const canvases = document.querySelectorAll("canvas").length;
    const links = document.querySelectorAll("a[href]").length;
    const bodyTextLen = document.body.innerText.trim().length;
    return { h1, canvases, links, bodyTextLen };
  });

  // Viewports responsive overflow check
  const viewports = [
    { name: "desktop_1440", width: 1440, height: 900 },
    { name: "laptop_1280", width: 1280, height: 800 },
    { name: "tablet_768", width: 768, height: 1024 },
    { name: "mobile_375", width: 375, height: 812 },
  ];
  const responsiveRoutes = ["/", "/explore"];
  if (targetProject?.slug) responsiveRoutes.push(`/projects/${targetProject.slug}`);

  const responsiveAudit = [];
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const r of responsiveRoutes) {
      await page.goto(`${baseUrl}${r}`, { waitUntil: "load", timeout: 20000 });
      await page.waitForTimeout(600);
      const layout = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      }));
      responsiveAudit.push({ viewport: vp.name, route: r, ...layout });
    }
  }

  // Slow Mobile 3G audit on / and /explore
  await page.setViewportSize({ width: 375, height: 812 });
  const slow3gHome = await auditRouteInBrowser(page, baseUrl, "/", {
    slow3g: true,
    settleMs: 1200,
  });
  const slow3gExplore = await auditRouteInBrowser(page, baseUrl, "/explore", {
    slow3g: true,
    settleMs: 1200,
  });

  await browser.close();
  return {
    publicRoutes: publicAudit,
    protectedRoutesUnauth: protectedAudit,
    homeUi,
    responsiveAudit,
    responsiveOverflowCount: responsiveAudit.filter((x) => x.overflow).length,
    slow3g: {
      home: slow3gHome,
      explore: slow3gExplore,
    },
  };
}

function buildWeightedTargets(baseUrl, targetProject) {
  const slug = targetProject?.slug;
  const targets = [
    { weight: 18, name: "home", path: "/" },
    { weight: 18, name: "explore", path: "/explore" },
    { weight: 10, name: "communities", path: "/communities" },
    { weight: 20, name: "api_projects", path: "/api/projects" },
    { weight: 10, name: "api_communities", path: "/api/communities" },
    { weight: 5, name: "api_auth_session", path: "/api/auth/session" },
    { weight: 5, name: "api_health", path: "/api/health" },
  ];
  if (slug) {
    targets.push({ weight: 7, name: "project_page", path: `/projects/${slug}` });
    targets.push({ weight: 7, name: "api_project_detail", path: `/api/projects/${slug}` });
  } else {
    targets[0].weight += 7;
    targets[3].weight += 7;
  }

  const cumulative = [];
  let total = 0;
  for (const t of targets) {
    total += t.weight;
    cumulative.push({ ...t, maxWeight: total, url: `${baseUrl}${t.path}` });
  }
  return { cumulative, totalWeight: total };
}

function pickWeightedTarget(weighted) {
  const r = Math.random() * weighted.totalWeight;
  for (const item of weighted.cumulative) {
    if (r <= item.maxWeight) return item;
  }
  return weighted.cumulative[0];
}

async function runReadOnlyLoadStage(baseUrl, targetProject, vus, durationSec) {
  const agent = new https.Agent({
    keepAlive: true,
    maxSockets: Math.max(32, vus + 16),
    keepAliveMsecs: 15000,
  });

  const weighted = buildWeightedTargets(baseUrl, targetProject);
  const latencies = [];
  const statusCodes = {};
  const cacheHeaders = {};
  const byEndpoint = {};
  let totalRequests = 0;
  let errorRequests = 0;
  let bytesReceived = 0;
  const errorsSample = [];

  const deadline = performance.now() + durationSec * 1000;
  const stageStart = performance.now();

  const workers = Array.from({ length: vus }, (_, workerId) =>
    (async () => {
      // Stagger worker ramp slightly within the first 250ms to prevent artificial synchronized tick
      await new Promise((r) => setTimeout(r, (workerId % 25) * 10));
      while (performance.now() < deadline) {
        const target = pickWeightedTarget(weighted);
        const res = await httpRequest(agent, target.url, { timeoutMs: 12000 });
        totalRequests += 1;
        bytesReceived += res.bytes;
        const codeKey = String(res.status);
        statusCodes[codeKey] = (statusCodes[codeKey] || 0) + 1;

        const cacheKey = String(res.headers["x-vercel-cache"] || "NONE");
        cacheHeaders[cacheKey] = (cacheHeaders[cacheKey] || 0) + 1;

        if (!byEndpoint[target.name]) {
          byEndpoint[target.name] = { count: 0, errors: 0, latencies: [] };
        }
        byEndpoint[target.name].count += 1;
        byEndpoint[target.name].latencies.push(res.latencyMs);

        if (res.status === 0 || res.status >= 500 || res.status === 429) {
          errorRequests += 1;
          byEndpoint[target.name].errors += 1;
          if (errorsSample.length < 10) {
            errorsSample.push({
              endpoint: target.name,
              status: res.status,
              error: res.error || null,
            });
          }
        }
        latencies.push(res.latencyMs);
      }
    })()
  );

  await Promise.all(workers);
  const elapsedSec = (performance.now() - stageStart) / 1000;
  agent.destroy();

  const endpointBreakdown = {};
  for (const [name, data] of Object.entries(byEndpoint)) {
    endpointBreakdown[name] = {
      requests: data.count,
      errors: data.errors,
      ...summarizeLatencies(data.latencies),
    };
  }

  return {
    vus,
    durationSec: round(elapsedSec),
    totalRequests,
    rps: round(totalRequests / Math.max(0.1, elapsedSec)),
    throughputKbPerSec: round(bytesReceived / 1024 / Math.max(0.1, elapsedSec)),
    errorRequests,
    errorRatePct: round((errorRequests / Math.max(1, totalRequests)) * 100, 3),
    statusCodes,
    xVercelCache: cacheHeaders,
    latency: summarizeLatencies(latencies),
    byEndpoint: endpointBreakdown,
    errorsSample,
  };
}

function openSseProbeStream(agent, baseUrl) {
  const url = new URL(`${baseUrl}/api/realtime?channels=feed`);
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    let firstEventAt = null;
    let bytes = 0;
    let reqRef = null;
    let resRef = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({
        ...result,
        close: () => {
          try {
            resRef?.destroy();
            reqRef?.destroy();
          } catch {
            // ignore
          }
        },
      });
    };

    const timer = setTimeout(() => {
      finish({
        connected: false,
        status: resRef?.statusCode ?? 0,
        ttfeMs: round(performance.now() - started),
        error: "SSE timeout waiting for initial connected event",
      });
    }, 6000);

    reqRef = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          accept: "text/event-stream",
          "user-agent": "CodeBloom-Prod-SSE-Probe/1.0",
        },
        agent,
      },
      (res) => {
        resRef = res;
        if (res.statusCode !== 200) {
          clearTimeout(timer);
          finish({
            connected: false,
            status: res.statusCode ?? 0,
            ttfeMs: round(performance.now() - started),
            error: `Unexpected status ${res.statusCode}`,
          });
          return;
        }
        let buffer = "";
        res.on("data", (chunk) => {
          bytes += chunk.length;
          buffer += chunk.toString("utf8");
          if (firstEventAt === null && buffer.includes("connected")) {
            firstEventAt = performance.now() - started;
            clearTimeout(timer);
            finish({
              connected: true,
              status: 200,
              contentType: res.headers["content-type"] || null,
              ttfeMs: round(firstEventAt),
              bytes,
              error: null,
            });
          }
        });
        res.on("error", (err) => {
          clearTimeout(timer);
          finish({
            connected: false,
            status: res.statusCode ?? 0,
            ttfeMs: round(performance.now() - started),
            error: err.message,
          });
        });
      }
    );

    reqRef.on("error", (err) => {
      clearTimeout(timer);
      finish({
        connected: false,
        status: 0,
        ttfeMs: round(performance.now() - started),
        error: err.message,
      });
    });

    reqRef.end();
  });
}

async function runPublicSseProbe(baseUrl, streamCount = 25) {
  const agent = new https.Agent({ keepAlive: true, maxSockets: streamCount + 8 });
  const results = await Promise.all(
    Array.from({ length: streamCount }, () => openSseProbeStream(agent, baseUrl))
  );
  // Hold open briefly to confirm stable keepalive without immediate drop, then close cleanly
  await new Promise((r) => setTimeout(r, 2500));
  for (const r of results) r.close();
  agent.destroy();

  const connected = results.filter((r) => r.connected);
  const ttfes = connected.map((r) => r.ttfeMs);
  return {
    requestedStreams: streamCount,
    connectedStreams: connected.length,
    failedStreams: streamCount - connected.length,
    ttfe: summarizeLatencies(ttfes),
    sampleErrors: results.filter((r) => !r.connected).slice(0, 5).map((r) => r.error),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const baseUrl = args.baseUrl.replace(/\/$/, "");
  const outPath = path.resolve(args.out);
  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const sharedAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

  console.log(`[prod-audit] Discovering live public targets from ${baseUrl}...`);
  const projectsRes = await httpRequest(sharedAgent, `${baseUrl}/api/projects`, { keepBody: true });
  let projectsJson = {};
  try {
    projectsJson = JSON.parse(projectsRes.bodyText || "{}");
  } catch {
    projectsJson = {};
  }
  const publicProjects = Array.isArray(projectsJson.projects) ? projectsJson.projects : [];
  const targetProject = publicProjects[0] || null;
  console.log(
    `[prod-audit] Public projects=${publicProjects.length}, sampleSlug=${targetProject?.slug || "none"}`
  );

  console.log("[prod-audit] Running Section A: Security, Headers, Auth & Health probes...");
  const securityAndHealth = await runSecurityAndHeadersAudit(baseUrl, targetProject, sharedAgent);
  sharedAgent.destroy();

  console.log("[prod-audit] Running Section B: Real Google Chrome Playwright CWV & Responsive Audit...");
  const browserAudit = await runBrowserAudit(baseUrl, args.chromePath, targetProject);

  console.log("[prod-audit] Running Section C1: Public Read-Only SSE Probe (25 streams)...");
  const sseProbe = await runPublicSseProbe(baseUrl, 25);

  console.log("[prod-audit] Running Section C2: Read-Only Concurrency Ramp (1, 5, 10, 25, 50, 100 VUs)...");
  const stages = [
    { vus: 1, durationSec: 8 },
    { vus: 5, durationSec: 10 },
    { vus: 10, durationSec: 10 },
    { vus: 25, durationSec: 10 },
    { vus: 50, durationSec: 10 },
    { vus: 100, durationSec: 10 },
  ];
  const loadStages = [];
  for (const s of stages) {
    console.log(`  -> Stage ${s.vus} VUs for ${s.durationSec}s...`);
    const result = await runReadOnlyLoadStage(baseUrl, targetProject, s.vus, s.durationSec);
    console.log(
      `     reqs=${result.totalRequests}, rps=${result.rps}, p95=${result.latency.p95Ms}ms, err=${result.errorRatePct}%`
    );
    loadStages.push(result);
    await new Promise((r) => setTimeout(r, 1500));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    targetBaseUrl: baseUrl,
    mode: "non-destructive-production-audit",
    discoveredPublicProjectsCount: publicProjects.length,
    samplePublicProjectSlug: targetProject?.slug || null,
    securityAndHealth,
    browserAudit,
    sseProbe,
    loadStages,
  };

  await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[prod-audit] Saved report to ${outPath}`);
}

main().catch((err) => {
  console.error("[prod-audit] Fatal error:", err);
  process.exit(1);
});
