"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, MotionConfig, type Transition } from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface MorphingDialogContextValue {
  isOpen: boolean;
  setIsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  uniqueId: string;
  triggerRef: React.RefObject<HTMLDivElement | null>;
}

const MorphingDialogContext = createContext<MorphingDialogContextValue | null>(null);

function useMorphingDialog() {
  const ctx = useContext(MorphingDialogContext);
  if (!ctx) {
    throw new Error("MorphingDialog components must be used within <MorphingDialog>");
  }
  return ctx;
}

const DEFAULT_TRANSITION: Transition = {
  type: "spring",
  stiffness: 200,
  damping: 24,
};

export function MorphingDialog({
  children,
  transition = DEFAULT_TRANSITION,
}: {
  children: React.ReactNode;
  transition?: Transition;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const uniqueId = useId();
  const triggerRef = useRef<HTMLDivElement | null>(null);

  const value = useMemo(
    () => ({ isOpen, setIsOpen, uniqueId, triggerRef }),
    [isOpen, uniqueId]
  );

  return (
    <MorphingDialogContext.Provider value={value}>
      <MotionConfig transition={transition}>{children}</MotionConfig>
    </MorphingDialogContext.Provider>
  );
}

export function MorphingDialogTrigger({
  children,
  className,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { setIsOpen, isOpen, uniqueId, triggerRef } = useMorphingDialog();

  const handleClick = useCallback(() => {
    setIsOpen((prev) => !prev);
  }, [setIsOpen]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setIsOpen((prev) => !prev);
      }
    },
    [setIsOpen]
  );

  return (
    <motion.div
      ref={triggerRef}
      layoutId={`dialog-${uniqueId}`}
      className={cn("relative cursor-pointer", className)}
      style={style}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      aria-controls={`morphing-dialog-content-${uniqueId}`}
    >
      {children}
    </motion.div>
  );
}

export function MorphingDialogContainer({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isOpen, setIsOpen, uniqueId } = useMorphingDialog();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, setIsOpen]);

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence initial={false} mode="sync">
      {isOpen && (
        <div className="cb-morph-container" key={`container-${uniqueId}`}>
          <motion.div
            key={`backdrop-${uniqueId}`}
            className="cb-morph-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsOpen(false)}
          />
          <div className="cb-morph-positioner">{children}</div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export function MorphingDialogContent({
  children,
  className,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { setIsOpen, uniqueId, triggerRef } = useMorphingDialog();
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        contentRef.current &&
        target &&
        !contentRef.current.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [setIsOpen, triggerRef]);

  return (
    <motion.div
      ref={contentRef}
      layoutId={`dialog-${uniqueId}`}
      id={`morphing-dialog-content-${uniqueId}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`morphing-dialog-title-${uniqueId}`}
      className={cn("cb-morph-content", className)}
      style={style}
    >
      {children}
    </motion.div>
  );
}

export function MorphingDialogImage({
  src,
  alt,
  className,
  style,
}: {
  src: string;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { uniqueId } = useMorphingDialog();

  return (
    <motion.img
      src={src}
      alt={alt}
      className={cn(className)}
      style={style}
      layoutId={`dialog-img-${uniqueId}`}
    />
  );
}

export function MorphingDialogTitle({
  children,
  className,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { uniqueId } = useMorphingDialog();

  return (
    <motion.div
      layoutId={`dialog-title-${uniqueId}`}
      id={`morphing-dialog-title-${uniqueId}`}
      className={cn(className)}
      style={style}
      layout="position"
    >
      {children}
    </motion.div>
  );
}

export function MorphingDialogSubtitle({
  children,
  className,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { uniqueId } = useMorphingDialog();

  return (
    <motion.div
      layoutId={`dialog-subtitle-${uniqueId}`}
      className={cn(className)}
      style={style}
      layout="position"
    >
      {children}
    </motion.div>
  );
}

export function MorphingDialogDescription({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { uniqueId } = useMorphingDialog();

  return (
    <motion.div
      key={`desc-${uniqueId}`}
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ duration: 0.22 }}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
}

export function MorphingDialogClose({
  children,
  className,
  ariaLabel = "Close dialog",
}: {
  children?: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  const { setIsOpen } = useMorphingDialog();

  return (
    <motion.button
      type="button"
      aria-label={ariaLabel}
      onClick={() => setIsOpen(false)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className={cn("cb-morph-close", className)}
    >
      {children ?? <X size={16} />}
    </motion.button>
  );
}
