"use client";

import { useEffect, useRef } from "react";

type RGB = [number, number, number];

interface ColorRamp {
  at: number; // scrollRatio 0..1
  low: RGB;
  mid: RGB;
  high: RGB;
  peak: RGB;
}

const COLOR_RAMPS: ColorRamp[] = [
  // 0.00: Classic Thermal Horizon (Crimson -> Burnt Orange -> Amber Gold -> White-Hot Cream)
  {
    at: 0.0,
    low: [145, 20, 6],
    mid: [245, 102, 12],
    high: [255, 215, 90],
    peak: [255, 253, 235],
  },
  // 0.30: Smoked Oxblood & Molten Copper (Deep Oxblood -> Terracotta -> Copper -> Champagne)
  {
    at: 0.3,
    low: [105, 14, 24],
    mid: [212, 52, 26],
    high: [246, 148, 60],
    peak: [255, 236, 206],
  },
  // 0.58: Burnished Bronze & Honey Amber (Espresso Umber -> Bronze -> Honey Gold -> Warm Ivory)
  {
    at: 0.58,
    low: [82, 36, 8],
    mid: [198, 102, 18],
    high: [248, 186, 54],
    peak: [255, 245, 214],
  },
  // 0.80: Deep Vermilion & Saffron (Dark Wine -> Fiery Vermilion -> Saffron -> Warm Pearl)
  {
    at: 0.8,
    low: [118, 18, 34],
    mid: [230, 68, 20],
    high: [252, 180, 64],
    peak: [255, 248, 224],
  },
  // 1.00: Return to Classic Thermal Horizon at Footer
  {
    at: 1.0,
    low: [145, 20, 6],
    mid: [245, 102, 12],
    high: [255, 215, 90],
    peak: [255, 253, 235],
  },
];

const LIGHT_COLOR_RAMPS: ColorRamp[] = [
  // 0.00: Sunlit Thermal Horizon (Soft Apricot -> Warm Amber -> Burnt Orange -> Deep Terracotta)
  {
    at: 0.0,
    low: [253, 230, 196],
    mid: [245, 158, 11],
    high: [220, 68, 5],
    peak: [154, 42, 12],
  },
  // 0.35: Warm Sand & Copper
  {
    at: 0.35,
    low: [252, 224, 206],
    mid: [234, 118, 58],
    high: [194, 58, 22],
    peak: [132, 28, 24],
  },
  // 0.70: Honey Gold & Bronze
  {
    at: 0.7,
    low: [253, 236, 198],
    mid: [238, 168, 44],
    high: [198, 92, 16],
    peak: [128, 52, 12],
  },
  // 1.00: Return to Sunlit Thermal Horizon
  {
    at: 1.0,
    low: [253, 230, 196],
    mid: [245, 158, 11],
    high: [220, 68, 5],
    peak: [154, 42, 12],
  },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRGB(c1: RGB, c2: RGB, t: number): RGB {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}

function getRampForScroll(ratio: number, isLight: boolean): { low: RGB; mid: RGB; high: RGB; peak: RGB } {
  const ramps = isLight ? LIGHT_COLOR_RAMPS : COLOR_RAMPS;
  const clamped = Math.min(1, Math.max(0, ratio));
  for (let i = 0; i < ramps.length - 1; i++) {
    const a = ramps[i];
    const b = ramps[i + 1];
    if (clamped >= a.at && clamped <= b.at) {
      const t = (clamped - a.at) / Math.max(0.0001, b.at - a.at);
      return {
        low: lerpRGB(a.low, b.low, t),
        mid: lerpRGB(a.mid, b.mid, t),
        high: lerpRGB(a.high, b.high, t),
        peak: lerpRGB(a.peak, b.peak, t),
      };
    }
  }
  const last = ramps[ramps.length - 1];
  return { low: last.low, mid: last.mid, high: last.high, peak: last.peak };
}

/**
 * Renders the glowing, tiled pixel grid across the landing page.
 * Both the pixel wave geometry and the color palette smoothly transition
 * as the user scrolls down the page.
 */
export function ThermalGridScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { desynchronized: true }) ?? canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;

    let targetScrollRatio = 0;
    let currentScrollRatio = 0;
    let targetScrollY = 0;
    let currentScrollY = 0;
    let cachedMaxScroll = 1;

    const startTime = performance.now();
    let lastFrameTime = 0;
    let introElapsed = 0;

    const measureMaxScroll = () => {
      cachedMaxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    };

    const updateScrollTargets = () => {
      targetScrollY = window.scrollY;
      targetScrollRatio = Math.min(Math.max(targetScrollY / cachedMaxScroll, 0), 1);
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      measureMaxScroll();
      updateScrollTargets();
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", updateScrollTargets, { passive: true });
    const bodyObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          measureMaxScroll();
          updateScrollTargets();
        })
      : null;
    bodyObserver?.observe(document.body);

    const colorLUT = new Array<string>(256);
    let lastLutKey = "";

    const updateColorLUT = (ramp: { low: RGB; mid: RGB; high: RGB; peak: RGB }, isLight: boolean) => {
      const key = `${isLight ? 1 : 0}:${ramp.low[0]},${ramp.mid[0]},${ramp.high[0]},${ramp.peak[0]}`;
      if (key === lastLutKey) return;
      lastLutKey = key;
      for (let i = 0; i < 256; i++) {
        const intensity = i / 255;
        let red = 0;
        let green = 0;
        let blue = 0;
        if (intensity < 0.28) {
          const k = intensity / 0.28;
          if (isLight) {
            red = Math.round(lerp(235, ramp.low[0], k));
            green = Math.round(lerp(229, ramp.low[1], k));
            blue = Math.round(lerp(219, ramp.low[2], k));
          } else {
            red = Math.round(ramp.low[0] * k);
            green = Math.round(ramp.low[1] * k);
            blue = Math.round(ramp.low[2] * k);
          }
        } else if (intensity < 0.58) {
          const k = (intensity - 0.28) / 0.3;
          red = Math.round(lerp(ramp.low[0], ramp.mid[0], k));
          green = Math.round(lerp(ramp.low[1], ramp.mid[1], k));
          blue = Math.round(lerp(ramp.low[2], ramp.mid[2], k));
        } else if (intensity < 0.82) {
          const k = (intensity - 0.58) / 0.24;
          red = Math.round(lerp(ramp.mid[0], ramp.high[0], k));
          green = Math.round(lerp(ramp.mid[1], ramp.high[1], k));
          blue = Math.round(lerp(ramp.mid[2], ramp.high[2], k));
        } else {
          const k = (intensity - 0.82) / 0.18;
          red = Math.round(lerp(ramp.high[0], ramp.peak[0], k));
          green = Math.round(lerp(ramp.high[1], ramp.peak[1], k));
          blue = Math.round(lerp(ramp.high[2], ramp.peak[2], k));
        }
        colorLUT[i] = `rgb(${red},${green},${blue})`;
      }
    };

    let isLight = document.documentElement.getAttribute("data-theme") === "light";
    const themeObserver = typeof MutationObserver !== "undefined"
      ? new MutationObserver(() => {
          isLight = document.documentElement.getAttribute("data-theme") === "light";
        })
      : null;
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const onVisibilityChange = () => {
      if (document.hidden) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (!reduceMotion && rafId === 0) {
        lastFrameTime = performance.now();
        rafId = requestAnimationFrame(draw);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const draw = (now: number) => {
      const t = reduceMotion ? 0 : (now - startTime) * 0.001;
      if (lastFrameTime === 0) {
        lastFrameTime = now;
      } else {
        // Clamp frame delta so hydration/GC pauses never cause choppy jumps
        introElapsed += Math.min(0.033, Math.max(0, (now - lastFrameTime) * 0.001));
        lastFrameTime = now;
      }

      // Smooth damped interpolation for buttery scroll & color transitions
      currentScrollRatio += (targetScrollRatio - currentScrollRatio) * 0.085;
      currentScrollY += (targetScrollY - currentScrollY) * 0.085;
      const scrollVelocity = Math.min(0.22, Math.abs(targetScrollY - currentScrollY) * 0.0014);

      ctx.clearRect(0, 0, width, height);

      const tileSize = width < 640 ? 14 : 18;
      const gap = 1.5;
      const cell = tileSize - gap;

      const scrollEngage = Math.min(1, currentScrollRatio / 0.12);
      const footerWeight = Math.max(0, (currentScrollRatio - 0.85) / 0.15);
      const midWeight = scrollEngage * (1 - footerWeight);

      const scrollOffsetPx = (currentScrollY * 0.22) % tileSize;
      const startRowPx = -scrollOffsetPx;
      const cols = Math.ceil(width / tileSize);
      const rows = Math.ceil((height - startRowPx) / tileSize) + 1;
      const rowBaseIndex = Math.floor((currentScrollY * 0.22) / tileSize);
      const ramp = getRampForScroll(currentScrollRatio, isLight);
      updateColorLUT(ramp, isLight);

      const introActive = !reduceMotion && introElapsed < 4.2 && currentScrollRatio < 0.08;
      const introScrollFade = Math.max(0, 1 - currentScrollRatio / 0.08);
      let prevAlpha = 1;
      let prevColor = "";

      for (let r = 0; r < rows; r++) {
        const y = startRowPx + r * tileSize;
        if (y + cell < 0 || y > height) continue;

        const ny = y / Math.max(1, height);
        // Hero horizon profile (0.38 -> 1.0, pure black above)
        const heroProfile = Math.max(0, (ny - 0.38) / 0.62);

        // Scroll horizon profile: rises slightly higher as you scroll, but always
        // fades cleanly to pure #0A0A0A black at the top just like the hero
        const scrollTopThreshold = 0.22 + Math.sin(currentScrollRatio * Math.PI * 2) * 0.08;
        const scrollProfile = Math.max(0, (ny - scrollTopThreshold) / (1 - scrollTopThreshold));

        // Blend smoothly between Hero -> Scroll Horizon -> Footer Horizon
        const baseHeat = heroProfile * (1 - midWeight) + scrollProfile * midWeight;

        for (let c = 0; c < cols; c++) {
          const x = c * tileSize;
          const nx = x / Math.max(1, width);

          const scrollPhase = currentScrollRatio * 7.5;
          const wave =
            Math.sin(nx * 5.0 + t * 0.55 + scrollPhase) * 0.08 +
            Math.cos(nx * 9.5 - t * 0.38 - scrollPhase * 0.65) * 0.045 +
            Math.sin((c * 12.9898 + (r + rowBaseIndex) * 78.233) * 0.16 + t * 0.9) * 0.03;

          const horizon = Math.min(1, Math.max(0, baseHeat + wave * (0.65 + midWeight * 0.6) + scrollVelocity));

          const curvePower = 1.5 - midWeight * 0.25;
          const maxCap = 1.0 - midWeight * 0.34;
          let intensity = Math.min(maxCap, Math.pow(horizon, curvePower));
          if (intensity < 0.02) continue;

          let drawY = y;
          let fallAlpha = 1;

          if (introActive) {
            const s1 = Math.sin(c * 12.9898 + r * 78.233) * 43758.5453;
            const rand = s1 - Math.floor(s1);
            const s2 = Math.sin(c * 37.719) * 19341.231;
            const colRand = s2 - Math.floor(s2);

            const delay = colRand * 0.65 + (1 - ny) * 0.85 + rand * 0.55;
            const fallDuration = 1.45 + rand * 0.55;
            const localT = (introElapsed - delay) / fallDuration;

            if (localT <= 0) {
              if (introScrollFade > 0.5) continue;
              fallAlpha = 1 - introScrollFade;
            } else if (localT < 1) {
              const inv = 1 - localT;
              const eased = 1 - inv * inv * inv * inv;
              const dropDistance = height * (0.42 + rand * 0.48) * introScrollFade;
              drawY = y - dropDistance * (1 - eased);
              if (drawY + cell < 0) continue;
              fallAlpha = Math.min(1, localT * 2.2);
              intensity = Math.min(1, intensity + (1 - eased) * 0.14);
            }
          }

          const lutIndex = Math.min(255, Math.max(0, Math.round(intensity * 255)));
          const color = colorLUT[lutIndex];
          if (color !== prevColor) {
            ctx.fillStyle = color;
            prevColor = color;
          }
          if (fallAlpha !== prevAlpha) {
            ctx.globalAlpha = fallAlpha;
            prevAlpha = fallAlpha;
          }
          ctx.fillRect(x, drawY, cell, cell);
        }
      }
      if (prevAlpha !== 1) {
        ctx.globalAlpha = 1;
      }

      if (!reduceMotion) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", updateScrollTargets);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      bodyObserver?.disconnect();
      themeObserver?.disconnect();
    };
  }, []);

  return (
    <div
      className="cb-thermal-backdrop"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1,
        pointerEvents: "none",
        background:
          "radial-gradient(120% 48% at 50% 100%, rgba(245, 158, 11, 0.16) 0%, rgba(180, 45, 10, 0.08) 45%, #0a0a0a 80%)",
        overflow: "hidden",
      }}
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        className="cb-thermal-canvas"
        style={{
          display: "block",
          width: "100%",
          height: "100%",
        }}
      />
    </div>
  );
}
