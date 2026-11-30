"use client";

import { useEffect, useRef } from "react";

interface WordPixel {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  delay: number;
  duration: number;
  ny: number;
  nx: number;
  phase: number;
}

const DARK_PALETTE = {
  low: [255, 138, 36] as const,
  mid: [255, 218, 130] as const,
  high: [255, 246, 218] as const,
  peak: [255, 254, 246] as const,
};

const LIGHT_PALETTE = {
  low: [164, 42, 16] as const,
  mid: [96, 26, 14] as const,
  high: [42, 18, 14] as const,
  peak: [16, 12, 10] as const,
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutQuart(t: number): number {
  const inv = 1 - t;
  return 1 - inv * inv * inv * inv;
}

/**
 * Renders the footer CODEBLOOM wordmark as a scroll-triggered pixel mosaic.
 * Starts completely invisible; when scrolled into view, pixels rise and
 * converge from the surrounding thermal grid to assemble "CODEBLOOM".
 */
export function PixelWordmark() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext("2d", { desynchronized: true }) ?? canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let tileSize = 8;
    let cell = 6.5;
    let pixels: WordPixel[] = [];

    let isVisible = false;
    let animStart: number | null = null;
    let hasAssembled = false;
    let pointerX = -9999;
    let pointerY = -9999;
    let disposed = false;

    const buildPixels = () => {
      const rect = wrap.getBoundingClientRect();
      width = Math.max(300, Math.floor(rect.width));
      height = Math.max(120, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      tileSize = width < 480 ? 5 : width < 900 ? 7 : 9;
      const gap = width < 480 ? 1 : 1.5;
      cell = tileSize - gap;

      // Render "CODEBLOOM" onto an offscreen canvas to sample exact glyph pixels
      const offscreen = document.createElement("canvas");
      offscreen.width = width;
      offscreen.height = height;
      const octx = offscreen.getContext("2d");
      if (!octx) return;

      octx.clearRect(0, 0, width, height);
      octx.fillStyle = "#ffffff";
      octx.textAlign = "center";
      octx.textBaseline = "middle";

      // Fit text cleanly across ~96% of container width with 1.22x horizontal stretch matching Coolvetica HC wordmark
      const stretchX = 1.22;
      let fontSize = Math.floor(height * 0.92);
      octx.font = `850 ${fontSize}px "Coolvetica HC", "Arial Narrow", Impact, sans-serif`;
      const measured = octx.measureText("CODEBLOOM").width * stretchX;
      const targetWidth = width * 0.96;
      if (measured > 0) {
        fontSize = Math.floor(fontSize * (targetWidth / measured));
      }
      octx.save();
      octx.translate(width / 2, height * 0.52);
      octx.scale(stretchX, Math.min(1.18, (height * 0.9) / Math.max(1, fontSize * 0.82)));
      octx.font = `850 ${fontSize}px "Coolvetica HC", "Arial Narrow", Impact, sans-serif`;
      octx.fillText("CODEBLOOM", 0, 0);
      octx.restore();

      const img = octx.getImageData(0, 0, width, height).data;
      const nextPixels: WordPixel[] = [];

      const cols = Math.floor(width / tileSize);
      const rows = Math.floor(height / tileSize);

      for (let r = 0; r < rows; r++) {
        const ty = r * tileSize;
        const sampleY = Math.min(height - 1, Math.floor(ty + cell * 0.5));
        for (let c = 0; c < cols; c++) {
          const tx = c * tileSize;
          const sampleX = Math.min(width - 1, Math.floor(tx + cell * 0.5));
          const alpha = img[(sampleY * width + sampleX) * 4 + 3];
          if (alpha < 110) continue;

          const nx = tx / Math.max(1, width);
          const ny = ty / Math.max(1, height);

          // Deterministic organic scatter from the surrounding & lower thermal grid
          const seed1 = Math.sin(c * 12.9898 + r * 78.233) * 43758.5453;
          const rand1 = seed1 - Math.floor(seed1);
          const seed2 = Math.sin(c * 39.346 + r * 11.135) * 24634.6345;
          const rand2 = seed2 - Math.floor(seed2);

          const driftX = (rand1 - 0.5) * width * 0.24;
          const riseY = height * 0.55 + rand2 * height * 0.95;

          // Snap origin roughly to grid columns for crisp pixel-grid feel
          const sx = Math.round((tx + driftX) / tileSize) * tileSize;
          const sy = Math.round((ty + riseY) / tileSize) * tileSize;

          // Sweep from bottom-center & left-to-right with organic jitter
          const centerDist = Math.abs(nx - 0.5);
          const delay = centerDist * 0.48 + (1 - ny) * 0.4 + rand1 * 0.45;
          const duration = 1.25 + rand2 * 0.55;

          nextPixels.push({
            tx,
            ty,
            sx,
            sy,
            delay,
            duration,
            ny,
            nx,
            phase: rand1 * Math.PI * 2,
          });
        }
      }

      pixels = nextPixels;
    };

    const init = async () => {
      try {
        if (document.fonts?.ready) {
          await document.fonts.ready;
        }
      } catch {
        // Fallback to system condensed font if font API unavailable
      }
      if (!disposed) {
        buildPixels();
        if (reduceMotion) {
          draw(performance.now());
        }
      }
    };

    void init();

    let isLight = document.documentElement.getAttribute("data-theme") === "light";
    const themeObserver = typeof MutationObserver !== "undefined"
      ? new MutationObserver(() => {
          isLight = document.documentElement.getAttribute("data-theme") === "light";
        })
      : null;
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const startLoop = () => {
      if (!reduceMotion && rafId === 0 && !document.hidden) {
        rafId = requestAnimationFrame(draw);
      }
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          isVisible = true;
          if (animStart === null) {
            animStart = performance.now();
          }
          startLoop();
        } else if (entry.boundingClientRect.top > window.innerHeight) {
          // Reset when user scrolls back above the footer so it re-assembles cleanly
          isVisible = false;
          animStart = null;
          hasAssembled = false;
          ctx.clearRect(0, 0, width, height);
          stopLoop();
        } else {
          stopLoop();
        }
      },
      { threshold: 0.22 }
    );
    observer.observe(wrap);

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else if (isVisible || hasAssembled) {
        startLoop();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const onResize = () => buildPixels();
    window.addEventListener("resize", onResize);

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerX = e.clientX - rect.left;
      pointerY = e.clientY - rect.top;
    };
    const onPointerLeave = () => {
      pointerX = -9999;
      pointerY = -9999;
    };
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);

    const buildLut = (palette: Record<"low" | "mid" | "high" | "peak", readonly [number, number, number]>) => {
      const lut = new Array<string>(128);
      for (let i = 0; i < 128; i++) {
        const heat = i / 127;
        let r: number;
        let g: number;
        let b: number;
        if (heat < 0.38) {
          const k = heat / 0.38;
          r = Math.round(lerp(palette.low[0], palette.mid[0], k));
          g = Math.round(lerp(palette.low[1], palette.mid[1], k));
          b = Math.round(lerp(palette.low[2], palette.mid[2], k));
        } else if (heat < 0.74) {
          const k = (heat - 0.38) / 0.36;
          r = Math.round(lerp(palette.mid[0], palette.high[0], k));
          g = Math.round(lerp(palette.mid[1], palette.high[1], k));
          b = Math.round(lerp(palette.mid[2], palette.high[2], k));
        } else {
          const k = (heat - 0.74) / 0.26;
          r = Math.round(lerp(palette.high[0], palette.peak[0], k));
          g = Math.round(lerp(palette.high[1], palette.peak[1], k));
          b = Math.round(lerp(palette.high[2], palette.peak[2], k));
        }
        lut[i] = `rgb(${r},${g},${b})`;
      }
      return lut;
    };

    const darkLUT = buildLut(DARK_PALETTE);
    const lightLUT = buildLut(LIGHT_PALETTE);

    const draw = (now: number) => {
      ctx.clearRect(0, 0, width, height);

      // Before scrolling into view, keep CODEBLOOM completely invisible
      if (!isVisible && !hasAssembled && !reduceMotion) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      const lut = isLight ? lightLUT : darkLUT;
      const elapsed = reduceMotion ? 10 : animStart !== null ? (now - animStart) * 0.001 : 0;
      const shimmerTime = now * 0.0015;

      let allDone = true;
      let prevColor = "";
      let prevAlpha = 1;

      for (let i = 0; i < pixels.length; i++) {
        const p = pixels[i];
        const localT = reduceMotion ? 1 : (elapsed - p.delay) / p.duration;
        if (localT <= 0) {
          allDone = false;
          continue;
        }

        const clamped = Math.min(1, localT);
        if (clamped < 1) allDone = false;

        const eased = easeOutQuart(clamped);
        const x = lerp(p.sx, p.tx, eased);
        const y = lerp(p.sy, p.ty, eased);

        // Hover thermal ripple
        const dx = x - pointerX;
        const dy = y - pointerY;
        const distSq = dx * dx + dy * dy;
        const hoverBoost = distSq < 6400 ? (1 - Math.sqrt(distSq) / 80) * 0.55 : 0;

        // Subtle living shimmer once assembled
        const shimmer = clamped >= 1 ? Math.sin(shimmerTime + p.phase + p.nx * 4) * 0.06 : 0;

        // Start warm orange during flight, then settle into bright luminous ivory/cream to pop from background
        const settleBoost = eased * 0.36;
        const heat = Math.min(1, Math.max(0, 0.32 + settleBoost + (1 - p.ny) * 0.18 + hoverBoost + shimmer));
        const color = lut[Math.min(127, Math.max(0, Math.round(heat * 127)))];
        const alpha = Math.min(1, clamped * 1.35) * (isLight ? 0.86 : 0.88 + hoverBoost * 0.12);

        if (color !== prevColor) {
          ctx.fillStyle = color;
          prevColor = color;
        }
        if (alpha !== prevAlpha) {
          ctx.globalAlpha = alpha;
          prevAlpha = alpha;
        }
        ctx.fillRect(x, y, cell, cell);
      }
      if (prevAlpha !== 1) {
        ctx.globalAlpha = 1;
      }

      if (allDone && pixels.length > 0) {
        hasAssembled = true;
      }

      if (!reduceMotion && (isVisible || hasAssembled) && !document.hidden) {
        rafId = requestAnimationFrame(draw);
      } else {
        rafId = 0;
      }
    };

    return () => {
      disposed = true;
      stopLoop();
      observer.disconnect();
      themeObserver?.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return (
    <div ref={wrapRef} className="sw-word-canvas-wrap" aria-hidden="true">
      <canvas ref={canvasRef} className="sw-word-canvas" />
    </div>
  );
}
