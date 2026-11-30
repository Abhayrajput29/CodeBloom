// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/link", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");
  return {
    default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
      ReactModule.createElement("a", { href, ...props }, children),
  };
});
vi.mock("@/components/community-provider", () => ({ useCommunity: () => ({ projects: [] }) }));
vi.mock("@/components/project-card", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");
  return {
    ProjectCard: ({ project }: { project: { name: string } }) =>
      ReactModule.createElement("article", null, project.name),
  };
});
vi.mock("@/components/ui/page-state", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");
  return {
    PageHeading: ({ title }: { title: string }) => ReactModule.createElement("h1", null, title),
    EmptyState: () => ReactModule.createElement("p", null, "No projects"),
  };
});

import { FeedView } from "@/components/feed-view";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => vi.clearAllMocks());

describe("dashboard live feed", () => {
  it("shows a clear error and retries the live request without preview fallback", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Live data is unavailable." }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projects: [{ name: "Recovered live project" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<FeedView mode="home" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Live data is unavailable.");
    expect(screen.queryByText("Recovered live project")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Recovered live project")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
