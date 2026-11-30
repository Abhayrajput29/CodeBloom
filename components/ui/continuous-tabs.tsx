"use client";

import type { FC, ReactNode } from "react";
import { useState } from "react";
import { motion, LayoutGroup } from "motion/react";

export interface ContinuousTabItem {
  id: string;
  label: string;
  href?: string;
  ariaLabel?: string;
  ariaPressed?: boolean;
  onClick?: () => void;
  render?: (isActive: boolean) => ReactNode;
}

interface ContinuousTabsProps {
  tabs: ContinuousTabItem[];
  defaultActiveId?: string;
  activeId?: string;
  onChange?: (id: string) => void;
  className?: string;
}

export const ContinuousTabs: FC<ContinuousTabsProps> = ({
  tabs,
  defaultActiveId,
  activeId,
  onChange,
  className = "",
}) => {
  const [internalActive, setInternalActive] = useState<string>(
    defaultActiveId ?? tabs[0]?.id ?? ""
  );
  const currentActive = activeId ?? internalActive;

  const handleSelect = (tab: ContinuousTabItem) => {
    setInternalActive(tab.id);
    onChange?.(tab.id);
    tab.onClick?.();
  };

  return (
    <LayoutGroup>
      <nav
        aria-label="Primary"
        className={`cb-continuous-tabs relative flex items-center gap-0.5 sm:gap-1 p-1 sm:p-1.5 rounded-full border border-white/15 bg-gradient-to-b from-[#1a181c]/90 to-[#0e0d10]/95 shadow-[inset_0_-2px_4px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08),0_10px_24px_rgba(0,0,0,0.45)] backdrop-blur-md transition-all duration-300 ${className}`}
      >
        {tabs.map((tab) => {
          const isActive = currentActive === tab.id;
          const content = (
            <>
              {isActive && (
                <motion.div
                  layoutId="cb-nav-active-pill"
                  transition={{
                    type: "spring",
                    stiffness: 380,
                    damping: 30,
                    mass: 0.9,
                  }}
                  className="cb-continuous-pill absolute inset-0 rounded-full bg-[#eae8e3] shadow-xs"
                />
              )}

              <motion.span
                layout="position"
                className={`cb-continuous-label relative z-10 inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium transition-colors duration-200 ${
                  isActive
                    ? "is-active text-[#111113]"
                    : "text-[#d1d5db] hover:text-white"
                }`}
              >
                {tab.render ? tab.render(isActive) : tab.label}
              </motion.span>
            </>
          );

          if (tab.href) {
            return (
              <a
                key={tab.id}
                href={tab.href}
                aria-label={tab.ariaLabel}
                onClick={() => handleSelect(tab)}
                className="relative px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-full outline-none no-underline"
              >
                {content}
              </a>
            );
          }

          return (
            <button
              key={tab.id}
              type="button"
              aria-label={tab.ariaLabel}
              aria-pressed={tab.ariaPressed}
              onClick={() => handleSelect(tab)}
              className="relative px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-full outline-none bg-transparent border-0 cursor-pointer"
            >
              {content}
            </button>
          );
        })}
      </nav>
    </LayoutGroup>
  );
};
