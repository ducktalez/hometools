import { describe, expect, it } from "vitest";
import {
  MAX_PERSISTED_EXPANDED,
  buildPathTree,
  findNode,
  parsePersist,
  pathAncestors,
  serializePersist,
  storageKey,
} from "../src/sidebar/model";
import { isExpandable, nodeChildren, renderSidebar, type SidebarRenderState } from "../src/sidebar/html";

const IC = { chevron: "<svg>c</svg>", more: "<svg>m</svg>", play: "<svg>p</svg>" };

function rs(over: Partial<SidebarRenderState> = {}): SidebarRenderState {
  return { expanded: new Set(), collapsed: new Set(), activeId: null, lazy: new Map(), ...over };
}

describe("sidebar model", () => {
  it("storage key per scope", () => {
    expect(storageKey("video")).toBe("ht-sidebar-video");
  });

  it("parsePersist tolerates garbage", () => {
    expect(parsePersist(null)).toEqual({ open: true, expanded: [], collapsed: [] });
    expect(parsePersist("{bad", false).open).toBe(false);
    expect(parsePersist('{"open":false,"expanded":["a",1],"collapsed":"x"}')).toEqual({ open: false, expanded: ["a"], collapsed: [] });
  });

  it("persist roundtrip caps expanded list", () => {
    const expanded = Array.from({ length: MAX_PERSISTED_EXPANDED + 5 }, (_, i) => "n" + i);
    const p = parsePersist(serializePersist({ open: true, expanded, collapsed: ["s"] }));
    expect(p.expanded.length).toBe(MAX_PERSISTED_EXPANDED);
    expect(p.expanded[p.expanded.length - 1]).toBe("n" + (MAX_PERSISTED_EXPANDED + 4));
    expect(p.collapsed).toEqual(["s"]);
  });

  it("pathAncestors", () => {
    expect(pathAncestors("")).toEqual([]);
    expect(pathAncestors("a")).toEqual([]);
    expect(pathAncestors("a/b/c")).toEqual(["a", "a/b"]);
  });

  it("buildPathTree creates missing parents, sorts, sets counts", () => {
    const tree = buildPathTree(
      [
        { path: "b/x", count: 2 },
        { path: "a", count: 5 },
        { path: "b/y/z", count: 1 },
      ],
      "p:",
    );
    expect(tree.map((n) => n.id)).toEqual(["p:a", "p:b"]);
    const b = tree[1];
    expect(b.count).toBeUndefined();
    expect(b.hasChildren).toBe(true);
    expect(b.children?.map((n) => n.label)).toEqual(["x", "y"]);
    expect(findNode([{ id: "s", label: "S", nodes: tree }], "p:b/y/z")?.count).toBe(1);
  });
});

describe("sidebar html", () => {
  const sections = [
    {
      id: "lib",
      label: "Mediathek",
      actions: [{ id: "refresh", icon: "<svg>r</svg>", title: "Neu laden" }],
      nodes: [
        { id: "home", label: "Start" },
        { id: "f:a", label: "A <b>", hasChildren: true, play: true, menu: true, count: 3 },
        { id: "t:x", label: "Tag", checked: true },
      ],
    },
    { id: "empty", label: "Leer", nodes: [], emptyText: "Nichts" },
  ];

  it("renders ARIA tree, escapes labels, row buttons", () => {
    const h = renderSidebar(sections, rs({ activeId: "home" }), IC);
    expect(h).toContain('role="tree"');
    expect(h).toContain('data-sb-id="home"');
    expect(h).toContain('aria-current="page"');
    expect(h).toContain("A &lt;b&gt;");
    expect(h).toContain('data-sb-act="play"');
    expect(h).toContain('data-sb-act="menu"');
    expect(h).toContain('data-sb-action="refresh"');
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain('aria-checked="true"');
    expect(h).toContain("Nichts");
  });

  it("expanded lazy node shows loading/error/empty/children", () => {
    const one = [{ id: "s", label: "", nodes: [{ id: "n", label: "N", hasChildren: true }] }];
    const exp = new Set(["n"]);
    expect(renderSidebar(one, rs({ expanded: exp }), IC)).toContain("Lade …");
    expect(renderSidebar(one, rs({ expanded: exp, lazy: new Map([["n", "error" as const]]) }), IC)).toContain("Fehler beim Laden");
    expect(renderSidebar(one, rs({ expanded: exp, lazy: new Map([["n", []]]) }), IC)).toContain(">Leer<");
    const kids = renderSidebar(one, rs({ expanded: exp, lazy: new Map([["n", [{ id: "k", label: "Kid" }]]]) }), IC);
    expect(kids).toContain('data-sb-id="k"');
    expect(kids).toContain('aria-level="2"');
  });

  it("collapsed section hides nodes; header-less section not collapsible", () => {
    expect(renderSidebar(sections, rs({ collapsed: new Set(["lib"]) }), IC)).not.toContain('data-sb-id="home"');
    const bare = [{ id: "x", label: "", nodes: [{ id: "a", label: "A" }] }];
    const h = renderSidebar(bare, rs({ collapsed: new Set(["x"]) }), IC);
    expect(h).toContain('data-sb-id="a"');
    expect(h).not.toContain("sb-sec-head");
  });

  it("nodeChildren prefers inline children; isExpandable", () => {
    const n = { id: "n", label: "N", children: [{ id: "c", label: "C" }] };
    expect(nodeChildren(n, new Map([["n", []]]))).toBe(n.children);
    expect(isExpandable(n)).toBe(true);
    expect(isExpandable({ id: "l", label: "L", children: [] })).toBe(false);
  });
});
