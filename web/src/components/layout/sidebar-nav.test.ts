import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const usePathname = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => usePathname() }));

const { PageHeader } = await import("@/components/page-header");
const { ACROSS_PROJECTS_NAV, WORKSPACE_HOME_NAV } = await import("./nav-items");
const { SidebarNav } = await import("./sidebar-nav");

function sidebarAt(pathname: string) {
  usePathname.mockReturnValue(pathname);
  return renderToStaticMarkup(
    createElement(SidebarNav, {
      items: WORKSPACE_HOME_NAV,
      label: "Workspace",
      more: { label: "Across projects", items: ACROSS_PROJECTS_NAV },
    }),
  );
}

describe("the Across projects disclosure", () => {
  it("is closed inside a project", () => {
    expect(sidebarAt("/projects/atlas/board")).toContain('aria-expanded="false"');
  });

  it("opens itself when one of its links is the current page", () => {
    const markup = sidebarAt("/tasks");
    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toContain('aria-current="page"');
  });
});

describe("PageHeader's Back link", () => {
  const header = (breadcrumb?: { label: string; href?: string }[]) =>
    renderToStaticMarkup(createElement(PageHeader, { title: "Milestone", breadcrumb }));

  it("goes to the last crumb that is a link", () => {
    const markup = header([{ label: "Atlas", href: "/projects/atlas" }, { label: "Milestones", href: "/projects/atlas/milestones" }]);
    expect(markup).toMatch(/<a aria-label="Back to Milestones"[^>]*href="\/projects\/atlas\/milestones"/);
    expect(markup.split("Back to ").length - 1).toBe(1);
  });

  it("is not there on a top-level page", () => {
    expect(header()).not.toContain("Back to");
  });
});
