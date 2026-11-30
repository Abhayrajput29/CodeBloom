"use client";

import Link from "next/link";
import type { Project } from "@/lib/demo-data";
import { ProjectArtwork } from "@/components/project-artwork";
import {
  MorphingDialog,
  MorphingDialogClose,
  MorphingDialogContainer,
  MorphingDialogContent,
  MorphingDialogDescription,
  MorphingDialogImage,
  MorphingDialogSubtitle,
  MorphingDialogTitle,
  MorphingDialogTrigger,
} from "@/components/ui/morphing-dialog";

interface ExpandableProjectCardProps {
  project: Project;
  index: number;
  imageSrc?: string;
  onContribute: (project: Project) => void;
}

export function ExpandableProjectCard({
  project,
  index,
  imageSrc,
  onContribute,
}: ExpandableProjectCardProps) {
  return (
    <MorphingDialog
      transition={{
        type: "spring",
        stiffness: 200,
        damping: 24,
      }}
    >
      <MorphingDialogTrigger
        className={`cb-work-card cb-work-expandable group${index === 0 ? " is-featured" : ""}`}
      >
        <div className="cb-work-rail" aria-hidden="true">
          <span className="cb-work-index">0{index + 1}</span>
          <span className="cb-work-line" />
          <span className="cb-work-monogram">{project.initials}</span>
        </div>

        <div className="cb-work-body-wrap">
          <div className="cb-work-media">
            {imageSrc ? (
              <MorphingDialogImage
                src={imageSrc}
                alt={`${project.name} preview`}
                className="cb-work-media-img"
              />
            ) : (
              <ProjectArtwork project={project} />
            )}
            <div className="cb-work-media-scrim" aria-hidden="true" />
            <span className="cb-work-expand-hint" aria-hidden="true">
              Quick view ↗
            </span>
          </div>

          <div className="cb-work-main">
            <div className="cb-work-top">
              <span className="cb-work-status">
                <i aria-hidden="true" />
                {project.status}
              </span>
              <span className="cb-work-author">
                by {project.author} · {project.votes} appreciations
              </span>
            </div>

            <MorphingDialogTitle className="cb-work-title">
              <Link
                href={`/projects/${project.slug}`}
                onClick={(e) => e.stopPropagation()}
              >
                {project.name}
              </Link>
            </MorphingDialogTitle>

            <MorphingDialogSubtitle className="cb-work-tagline">
              {project.tagline}
            </MorphingDialogSubtitle>
            <p className="cb-work-desc">{project.description}</p>

            <div className="cb-work-bottom">
              <div className="cb-work-tags">
                {project.tags.map((tag) => (
                  <span key={tag} className="cb-work-tag">
                    #{tag}
                  </span>
                ))}
              </div>

              <div className="cb-work-actions">
                <Link
                  href={`/projects/${project.slug}`}
                  className="cb-work-story-link"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>Read story</span>
                  <svg className="ico" aria-hidden="true">
                    <use href="#i-ne" />
                  </svg>
                </Link>
                <button
                  type="button"
                  className="works-card-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onContribute(project);
                  }}
                >
                  <span>Contribute</span>
                  <svg className="ico" aria-hidden="true">
                    <use href="#i-right" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      </MorphingDialogTrigger>

      <MorphingDialogContainer>
        <MorphingDialogContent
          style={{ borderRadius: "16px" }}
          className="cb-morph-card"
        >
          <div className="cb-morph-scroll">
            <div className="cb-morph-inner">
              <div className="cb-morph-hero-wrap">
                {imageSrc ? (
                  <MorphingDialogImage
                    src={imageSrc}
                    alt={`${project.name} preview`}
                    className="cb-morph-hero-img"
                  />
                ) : (
                  <ProjectArtwork project={project} />
                )}
              </div>

              <p className="cb-expand-eyebrow">
                0{index + 1} · {project.status} · {project.repo}
              </p>

              <MorphingDialogTitle className="cb-morph-title">
                {project.name}
              </MorphingDialogTitle>

              <MorphingDialogSubtitle className="cb-morph-subtitle">
                {project.tagline}
              </MorphingDialogSubtitle>

              <MorphingDialogDescription className="cb-morph-desc">
                <p className="cb-expand-desc">{project.description}</p>

                <div className="cb-expand-meta-grid">
                  <div>
                    <span className="cb-expand-meta-label">Created by</span>
                    <strong>{project.author}</strong>
                  </div>
                  <div>
                    <span className="cb-expand-meta-label">Appreciations</span>
                    <strong>{project.votes}</strong>
                  </div>
                  <div>
                    <span className="cb-expand-meta-label">Discussions</span>
                    <strong>{project.comments} threads</strong>
                  </div>
                </div>

                <div className="cb-work-tags">
                  {project.tags.map((tag) => (
                    <span key={tag} className="cb-work-tag">
                      #{tag}
                    </span>
                  ))}
                </div>

                <div className="cb-expand-actions">
                  <button
                    type="button"
                    className="cb-thermal-btn-primary"
                    onClick={() => onContribute(project)}
                  >
                    <span>Contribute to {project.name}</span>
                    <svg className="ico" aria-hidden="true">
                      <use href="#i-right" />
                    </svg>
                  </button>
                  <Link
                    href={`/projects/${project.slug}`}
                    className="cb-thermal-btn-secondary"
                  >
                    <span>Open full story ↗</span>
                  </Link>
                </div>
              </MorphingDialogDescription>
            </div>
          </div>

          <MorphingDialogClose ariaLabel={`Close ${project.name} preview`} />
        </MorphingDialogContent>
      </MorphingDialogContainer>
    </MorphingDialog>
  );
}
