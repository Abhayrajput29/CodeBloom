"use client";

import React, { useEffect, useRef } from "react";

interface AuthAsciiRainProps {
  isPasswordActive?: boolean;
  className?: string;
}

interface PixelColumn {
  x: number;
  y: number;
  speedMultiplier: number;
  length: number;
  isHotAmber: boolean;
}

export const AuthAsciiRain = React.memo(function AuthAsciiRain({
  isPasswordActive = false,
  className = "",
}: AuthAsciiRainProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const isPasswordActiveRef = useRef(isPasswordActive);
  isPasswordActiveRef.current = isPasswordActive;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationFrameId = 0;
    let width = 0;
    let height = 0;
    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const tileSize = 14;
    const gap = 2;
    const cell = tileSize - gap;

    const columns: PixelColumn[] = [];

    const syncColumns = (w: number, h: number) => {
      const targetCount = Math.max(1, Math.floor(w / tileSize));
      const offsetX = Math.floor((w - targetCount * tileSize) / 2);

      if (columns.length === 0) {
        for (let i = 0; i < targetCount; i++) {
          const len = Math.floor(7 + Math.random() * 12);
          columns.push({
            x: offsetX + i * tileSize,
            y: Math.random() * h * 1.4 - h * 0.3,
            speedMultiplier: 0.65 + Math.random() * 0.75,
            length: len,
            isHotAmber: Math.random() < 0.35,
          });
        }
        return;
      }

      for (let i = 0; i < Math.min(columns.length, targetCount); i++) {
        columns[i].x = offsetX + i * tileSize;
      }

      while (columns.length < targetCount) {
        const i = columns.length;
        const len = Math.floor(7 + Math.random() * 12);
        columns.push({
          x: offsetX + i * tileSize,
          y: Math.random() * h * 1.4 - h * 0.3,
          speedMultiplier: 0.65 + Math.random() * 0.75,
          length: len,
          isHotAmber: Math.random() < 0.35,
        });
      }

      if (columns.length > targetCount) {
        columns.length = targetCount;
      }
    };

    const handleResize = () => {
      const rect = container.getBoundingClientRect();
      const newWidth = Math.floor(rect.width);
      const newHeight = Math.floor(rect.height);

      if (newWidth <= 0 || newHeight <= 0) return;

      if (Math.abs(newWidth - width) > 1 || Math.abs(newHeight - height) > 1) {
        width = newWidth;
        height = newHeight;

        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        syncColumns(width, height);
      }
    };

    handleResize();

    const resizeObserver = new ResizeObserver(() => {
      handleResize();
    });
    resizeObserver.observe(container);

    let currentSpeed = 1.9;

    const render = () => {
      if (width <= 0 || height <= 0) {
        animationFrameId = requestAnimationFrame(render);
        return;
      }

      const targetSpeed = isPasswordActiveRef.current ? -3.2 : 1.9;
      currentSpeed += (targetSpeed - currentSpeed) * 0.08;

      const isLight =
        typeof document !== "undefined" &&
        document.documentElement.getAttribute("data-theme") === "light";

      // Clean obsidian or warm stone-linen backdrop fill with subtle decay
      ctx.fillStyle = isLight ? "rgba(235, 229, 219, 0.36)" : "rgba(10, 10, 12, 0.32)";
      ctx.fillRect(0, 0, width, height);

      // Subtle background grid lines reminiscent of the landing thermal grid
      ctx.fillStyle = isLight ? "rgba(17, 17, 19, 0.035)" : "rgba(255, 255, 255, 0.025)";
      const rows = Math.ceil(height / tileSize);
      for (let i = 0; i < columns.length; i++) {
        for (let r = 0; r < rows; r++) {
          ctx.fillRect(columns[i].x, r * tileSize, cell, cell);
        }
      }

      const isUpwards = currentSpeed < 0;

      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];

        for (let j = 0; j < col.length; j++) {
          const rawY = isUpwards
            ? col.y + j * tileSize
            : col.y + (col.length - 1 - j) * tileSize;

          // Snap to discrete pixel grid row for authentic pixel-art cadence
          const pixelY = Math.round(rawY / tileSize) * tileSize;
          if (pixelY < -tileSize || pixelY > height + tileSize) continue;

          const isHead = j === 0;
          const fade = 1 - j / col.length;

          if (isHead) {
            ctx.fillStyle = isLight ? "#9A2A0C" : col.isHotAmber ? "#FFF8E1" : "#FDE68A";
            ctx.shadowColor = col.isHotAmber
              ? "rgba(245, 158, 11, 0.9)"
              : "rgba(220, 68, 5, 0.85)";
            ctx.shadowBlur = isLight ? 4 : 10;
          } else if (fade > 0.65) {
            ctx.fillStyle = col.isHotAmber
              ? `rgba(245, 158, 11, ${0.4 + fade * 0.55})`
              : `rgba(220, 68, 5, ${0.45 + fade * 0.5})`;
            ctx.shadowBlur = 0;
          } else if (fade > 0.3) {
            ctx.fillStyle = isLight
              ? `rgba(234, 118, 58, ${0.25 + fade * 0.55})`
              : `rgba(185, 42, 12, ${0.25 + fade * 0.65})`;
            ctx.shadowBlur = 0;
          } else {
            ctx.fillStyle = isLight
              ? `rgba(245, 180, 120, ${0.18 + fade * 0.45})`
              : `rgba(110, 18, 14, ${0.12 + fade * 0.55})`;
            ctx.shadowBlur = 0;
          }

          ctx.fillRect(col.x, pixelY, cell, cell);
        }

        col.y += currentSpeed * col.speedMultiplier;

        if (currentSpeed >= 0) {
          if (col.y - col.length * tileSize > height) {
            col.y = -col.length * tileSize;
            col.speedMultiplier = 0.65 + Math.random() * 0.75;
            col.isHotAmber = Math.random() < 0.35;
          }
        } else {
          if (col.y + col.length * tileSize < -tileSize) {
            col.y = height + col.length * tileSize;
            col.speedMultiplier = 0.65 + Math.random() * 0.75;
            col.isHotAmber = Math.random() < 0.35;
          }
        }
      }

      ctx.shadowBlur = 0;
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`auth-ascii-rain-window absolute inset-0 w-full h-full pointer-events-none select-none overflow-hidden ${className}`}
      role="img"
      aria-label="Falling thermal pixels across authentication showcase window"
    >
      <canvas
        ref={canvasRef}
        className="block w-full h-full pointer-events-none"
      />
    </div>
  );
});
