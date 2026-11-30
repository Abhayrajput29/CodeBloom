"use client";

import Link from "next/link";

interface LandingHeroInteractiveProps {
  onStartJourney?: () => void;
}

export function LandingHeroInteractive({ onStartJourney }: LandingHeroInteractiveProps) {
  return (
    <section className="cb-thermal-hero relative w-full min-h-[92vh] sm:min-h-screen flex flex-col items-center justify-center text-center px-4 z-10 pointer-events-none">
      <div className="cb-thermal-hero-inner pointer-events-auto">
        <h1 className="cb-thermal-title">
          <span className="cb-thermal-title-sans">One space for every</span>
          <br />
          <em className="cb-thermal-title-serif">Project and builder</em>
        </h1>

        <p className="cb-thermal-sub">
          Transforming ideas into open-source software that communicates,
          <br className="hidden sm:inline" /> inspires, and stands out.
        </p>

        <div className="cb-thermal-actions">
          {onStartJourney ? (
            <button
              type="button"
              onClick={onStartJourney}
              className="cb-thermal-btn-primary"
            >
              <span>Start Journey</span>
              <svg className="ico" aria-hidden="true">
                <use href="#i-right" />
              </svg>
            </button>
          ) : (
            <Link href="/signup" className="cb-thermal-btn-primary">
              <span>Start Journey</span>
              <svg className="ico" aria-hidden="true">
                <use href="#i-right" />
              </svg>
            </Link>
          )}

          <Link href="/explore" className="cb-thermal-btn-secondary">
            <span>Explore More</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
