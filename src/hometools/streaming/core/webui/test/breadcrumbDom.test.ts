import { describe, it, expect, vi } from "vitest";
import { installState } from "./helpers";
import { renderBreadcrumb } from "../src/breadcrumb";
import type { BreadcrumbHooks } from "../src/breadcrumb";
import { buildLocation } from "../src/viewLocation";

function mk() {
  let click: (() => void) | null = null;
  const link = { dataset: { path: "a/b" }, addEventListener: (_t: string, f: () => void) => (click = f) };
  const hooks = {
    breadcrumb: { innerHTML: "", querySelectorAll: () => [link] },
    escHtml: (s: unknown) => String(s),
    showFolderView: vi.fn(),
  };
  return { hooks, click: () => click!() };
}

describe("renderBreadcrumb", () => {
  it("root only: current crumb, no links", () => {
    installState({ currentPath: "" });
    const m = mk();
    renderBreadcrumb(buildLocation("Video", ""), m.hooks as unknown as BreadcrumbHooks);
    expect(m.hooks.breadcrumb.innerHTML).toContain('class="current"');
    expect(m.hooks.breadcrumb.innerHTML).toContain("Video");
    expect(m.hooks.breadcrumb.innerHTML).not.toContain("<a");
  });
  it("path: parent crumbs are links, link click navigates", () => {
    const s = installState({ currentPath: "a/b/c" });
    const m = mk();
    renderBreadcrumb(buildLocation("Video", "a/b/c"), m.hooks as unknown as BreadcrumbHooks);
    expect(m.hooks.breadcrumb.innerHTML).toContain('data-path="a/b"');
    expect(m.hooks.breadcrumb.innerHTML).toContain('data-path=""');
    m.click();
    expect(s.currentPath).toBe("a/b");
    expect(m.hooks.showFolderView).toHaveBeenCalled();
  });
});
