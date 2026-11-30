"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

export function NavigationProgressBar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams.toString()}`;

  const [state, setState] = useState<{ active: boolean; progress: number; completing: boolean }>({
    active: false,
    progress: 0,
    completing: false,
  });

  const trickleRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const doneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRouteRef = useRef(routeKey);
  const activeRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (trickleRef.current) {
      clearInterval(trickleRef.current);
      trickleRef.current = null;
    }
    if (doneTimerRef.current) {
      clearTimeout(doneTimerRef.current);
      doneTimerRef.current = null;
    }
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  const complete = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    clearTimers();
    setState({ active: true, progress: 100, completing: true });
    doneTimerRef.current = setTimeout(() => {
      setState({ active: false, progress: 0, completing: false });
    }, 240);
  }, [clearTimers]);

  const start = useCallback(() => {
    clearTimers();
    activeRef.current = true;
    setState({ active: true, progress: 22, completing: false });

    trickleRef.current = setInterval(() => {
      setState((prev) => {
        if (!prev.active || prev.completing) return prev;
        const step = prev.progress < 55 ? 12 : prev.progress < 80 ? 5 : 1.5;
        return { ...prev, progress: Math.min(92, prev.progress + step) };
      });
    }, 110);

    safetyTimerRef.current = setTimeout(() => {
      complete();
    }, 6000);
  }, [clearTimers, complete]);

  useEffect(() => {
    if (routeKey !== lastRouteRef.current) {
      lastRouteRef.current = routeKey;
      const id = requestAnimationFrame(() => complete());
      return () => cancelAnimationFrame(id);
    }
  }, [routeKey, complete]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("http")) return;

      try {
        const nextUrl = new URL(href, window.location.origin);
        if (nextUrl.origin !== window.location.origin) return;
        const nextKey = `${nextUrl.pathname}?${nextUrl.searchParams.toString()}`;
        if (nextKey === lastRouteRef.current) return;
        start();
      } catch {
        // Ignore invalid URLs
      }
    };

    const onPopState = () => start();

    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
      clearTimers();
    };
  });

  if (!state.active) return null;

  return (
    <div
      className={`cb-nav-progress${state.completing ? " is-completing" : ""}`}
      role="progressbar"
      aria-label="Page navigation progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(state.progress)}
    >
      <div className="cb-nav-progress-bar" style={{ width: `${state.progress}%` }}>
        <span className="cb-nav-progress-spark" aria-hidden="true" />
      </div>
    </div>
  );
}

export function InlineProgressBar({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="cb-inline-progress" role="status" aria-live="polite">
      <div className="cb-inline-progress-track" aria-hidden="true">
        <div className="cb-inline-progress-fill" />
      </div>
      <span className="cb-inline-progress-label">{label}</span>
    </div>
  );
}
