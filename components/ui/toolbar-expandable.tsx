"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { cn } from "@/lib/utils";

const DEFAULT_TRANSITION = {
  type: "spring" as const,
  bounce: 0.1,
  duration: 0.25,
};

export interface ToolbarExpandableItem {
  id: string;
  label: string;
  badge?: boolean;
  title: React.ReactNode;
  content: React.ReactNode;
  buttonClassName?: string;
}

interface ToolbarExpandableProps {
  items: ToolbarExpandableItem[];
  activeId?: string | null;
  onActiveChange?: (id: string | null) => void;
  className?: string;
  panelWidth?: number;
}

function useElementMeasure<T extends HTMLElement>() {
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const observerRef = useRef<ResizeObserver | null>(null);

  const ref = useCallback((node: T | null) => {
    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }

    if (!node) return;

    const update = () => {
      const rect = node.getBoundingClientRect();
      setBounds({ width: rect.width, height: rect.height });
    };

    update();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => {
        update();
      });
      observer.observe(node);
      observerRef.current = observer;
    }
  }, []);

  return [ref, bounds] as const;
}

export function ToolbarExpandable({
  items,
  activeId,
  onActiveChange,
  className,
  panelWidth = 304,
}: ToolbarExpandableProps) {
  const [internalActive, setInternalActive] = useState<string | null>(null);
  const active = activeId !== undefined ? activeId : internalActive;
  const isOpen = active !== null;

  const setActive = useCallback(
    (next: string | null) => {
      if (activeId === undefined) {
        setInternalActive(next);
      }
      onActiveChange?.(next);
    },
    [activeId, onActiveChange]
  );

  const [contentRef, { height: heightContent }] = useElementMeasure<HTMLDivElement>();
  const [menuRef, { width: widthContainer }] = useElementMeasure<HTMLDivElement>();
  const containerRef = useRef<HTMLDivElement>(null);
  const closedWidth = widthContainer;

  useEffect(() => {
    function handleOutside(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setActive(null);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setActive(null);
      }
    }

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [setActive]);

  const targetWidth = isOpen ? Math.max(closedWidth, panelWidth) : closedWidth || undefined;

  return (
    <MotionConfig transition={DEFAULT_TRANSITION}>
      <div
        ref={containerRef}
        className={cn("cb-toolbar-expandable-anchor", className)}
        style={closedWidth ? { width: closedWidth } : undefined}
      >
        <motion.div
          className={cn("cb-toolbar-expandable-card", isOpen && "is-open")}
          animate={targetWidth ? { width: targetWidth } : undefined}
        >
          <div className="cb-toolbar-expandable-bar" ref={menuRef}>
            {items.map((item) => {
              const isSelected = active === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.label}
                  aria-expanded={isSelected}
                  className={cn(
                    "cb-toolbar-expandable-btn",
                    isSelected && "is-active",
                    item.buttonClassName
                  )}
                  onClick={() => {
                    setActive(isSelected ? null : item.id);
                  }}
                >
                  {item.title}
                  {item.badge && <i className="cb-toolbar-dot" aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          <div className="cb-toolbar-expandable-overflow">
            <AnimatePresence initial={false} mode="sync">
              {isOpen ? (
                <motion.div
                  key="content"
                  initial={{ height: 0 }}
                  animate={{ height: heightContent || 0 }}
                  exit={{ height: 0 }}
                  style={{ width: Math.max(closedWidth, panelWidth) }}
                >
                  <div ref={contentRef} className="cb-toolbar-expandable-body">
                    {items.map((item) => {
                      const isSelected = active === item.id;
                      return (
                        <motion.div
                          key={item.id}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: isSelected ? 1 : 0 }}
                          exit={{ opacity: 0 }}
                        >
                          <div className={isSelected ? "block" : "hidden"}>
                            {item.content}
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
}
