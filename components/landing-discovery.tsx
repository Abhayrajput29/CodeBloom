import Link from "next/link";
import type { LiveProject } from "@/lib/live-feed";

const trails = [
  {
    topic: "Developer tools",
    title: "Tools that smooth the work",
    description: "Small utilities and workflow ideas built to make everyday development feel lighter.",
    mark: "~/",
    tone: "blue",
  },
  {
    topic: "Open source",
    title: "Open work, shared early",
    description: "Browse published projects that invite questions, feedback, and the next useful contribution.",
    mark: "↗",
    tone: "violet",
  },
  {
    topic: "JavaScript",
    title: "Web apps & interactive UI",
    description: "Explore full-stack web builds, scripts, and browser experiments shared by makers.",
    mark: "◎",
    tone: "green",
  },
  {
    topic: "Design systems",
    title: "Interfaces with intention",
    description: "Find component kits, CSS craft, and visual systems behind thoughtful software.",
    mark: "▦",
    tone: "amber",
  },
] as const;

export function LandingDiscovery({ liveProjects = [] }: { liveProjects?: LiveProject[] }) {
  return (
    <section className="discovery" id="trails" aria-labelledby="discovery-title">
      <div className="discovery-inner">
        <header className="discovery-header">
          <p className="discovery-kicker"><span>(04)</span> Pick a trail</p>
          <h2 id="discovery-title">Follow your curiosity.</h2>
          <p>Start with a topic, open a project story, and see what you might learn or build next.</p>
        </header>

        <div className="cb-trail-ledger">
          {trails.map((trail, index) => {
            const count = liveProjects.filter((project) =>
              project.tags.some((tag) => tag.toLowerCase() === trail.topic.toLowerCase()),
            ).length;

            return (
              <Link
                className="cb-trail-row"
                href={`/explore?q=${encodeURIComponent(trail.topic)}`}
                key={trail.topic}
              >
                <span className="cb-trail-num">0{index + 1}</span>
                <span className="cb-trail-glyph" aria-hidden="true">{trail.mark}</span>
                <div className="cb-trail-heading">
                  <h3>{trail.title}</h3>
                  <small>{count} published {count === 1 ? "project" : "projects"}</small>
                </div>
                <p className="cb-trail-desc">{trail.description}</p>
                <span className="cb-trail-cta" aria-hidden="true">
                  Explore topic <b>↗</b>
                </span>
              </Link>
            );
          })}
        </div>

        <div className="discovery-note">
          <div>
            <p className="discovery-kicker">A good project story</p>
            <h3>Look beyond the screenshot.</h3>
          </div>
          <ol>
            <li><b>01</b><span>What problem started the idea?</span></li>
            <li><b>02</b><span>Which choices shaped the build?</span></li>
            <li><b>03</b><span>What would make the next version better?</span></li>
          </ol>
        </div>

        <div className="discovery-faq" aria-labelledby="discovery-faq-title">
          <h3 id="discovery-faq-title">A few quick answers</h3>
          <details>
            <summary>Can I explore without signing in?</summary>
            <p>Yes. Public published projects and stories are open to browse. An account is needed to vote, comment, bookmark, or publish.</p>
          </details>
          <details>
            <summary>Are the projects and activity on this page live?</summary>
            <p>Yes. Published projects, topic totals, and project stats come directly from our live MongoDB database.</p>
          </details>
          <details>
            <summary>Where should I go if I have something to share?</summary>
            <p>Open <Link href="/signup">Create account</Link> to begin publishing your project and collaborating with builders.</p>
          </details>
        </div>
      </div>
    </section>
  );
}
