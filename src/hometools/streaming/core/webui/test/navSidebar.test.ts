import { describe, expect, it } from "vitest";
import { activeNodeId, folderNodes, revealIds } from "../src/navSidebarWiring";
import { ALL_FOLDERS_ID, activeFolderId, folderSection, parseFolderNodeId, revealFolderIds, tagSection } from "../src/organizer/navSections";

const st = (currentPath: string, currentPlaylistId = "", globalSearchActive = false) => ({ currentPath, currentPlaylistId, globalSearchActive });

describe("player nav sidebar helpers", () => {
  it("activeNodeId maps view state", () => {
    expect(activeNodeId(st(""))).toBe("home");
    expect(activeNodeId(st("a/b"))).toBe("f:a/b");
    expect(activeNodeId(st("a/b", "__folder__"))).toBe("f:a/b");
    expect(activeNodeId(st("", "__favorites__"))).toBe("pl:__favorites__");
    expect(activeNodeId(st("__offline__"))).toBe("offline");
    expect(activeNodeId(st("a", "", true))).toBeNull();
  });

  it("revealIds = folder ancestors only", () => {
    expect(revealIds(st("a/b/c"))).toEqual(["f:a", "f:a/b"]);
    expect(revealIds(st("a/b", "pl1"))).toEqual([]);
    expect(revealIds(st("__offline__"))).toEqual([]);
  });

  it("folderNodes: ids, hasChildren, play, variant pick", () => {
    const item = (p: string) => ({ relative_path: p }) as CatalogItem;
    const all = [item("S/x.mp4"), item("S/Sub/y.mp4"), item("T/z.mp4")];
    const folder = (name: string, count: number, extra: Record<string, unknown> = {}) => ({
      name,
      displayName: name,
      isFavorite: false,
      count,
      thumbnail_url: "",
      thumbnail_lg_url: "",
      languages: [],
      variants: null,
      ...extra,
    });
    const nodes = folderNodes(
      "",
      {
        folders: [
          folder("S", 2),
          folder("T", 1, {
            displayName: "T",
            variants: [
              { name: "T (en)", lang: "en", subLang: "", count: 1 },
              { name: "T", lang: "de", subLang: "", count: 1 },
            ],
          }),
        ],
        files: [],
      },
      all,
      "de",
      { folder: "<svg/>" },
    );
    expect(nodes.map((n) => n.id)).toEqual(["f:S", "f:T"]);
    expect(nodes[0].hasChildren).toBe(true);
    expect(nodes[1].hasChildren).toBe(false);
    expect(nodes[0].play).toBe(true);
  });
});

describe("organizer nav sections", () => {
  const icons = { folder: "<svg>f</svg>", grid: "<svg>g</svg>", tag: "<svg>t</svg>" };

  it("folder section: all + per-root tree", () => {
    const sec = folderSection(
      [{ id: 3, path: "D:\\Media\\Clips", source: "", count: 7, available: true }],
      [
        { root_id: 3, folder: "a", count: 4 },
        { root_id: 3, folder: "a/b", count: 2 },
        { root_id: 9, folder: "x", count: 1 },
      ],
      icons,
    );
    expect(sec.nodes[0].id).toBe(ALL_FOLDERS_ID);
    const root = sec.nodes[1];
    expect(root.id).toBe("o:3:");
    expect(root.label).toBe("Clips");
    expect(root.children?.[0].id).toBe("o:3:a");
    expect(root.children?.[0].children?.[0].id).toBe("o:3:a/b");
    expect(sec.nodes.length).toBe(2);
  });

  it("folder id parse + active/reveal", () => {
    expect(parseFolderNodeId("o:3:a/b")).toEqual({ root: 3, folder: "a/b" });
    expect(parseFolderNodeId(ALL_FOLDERS_ID)).toEqual({ root: null, folder: "" });
    expect(activeFolderId({ root: null, folder: "" })).toBe(ALL_FOLDERS_ID);
    expect(activeFolderId({ root: 3, folder: "a/b" })).toBe("o:3:a/b");
    expect(revealFolderIds({ root: 3, folder: "a/b" })).toEqual(["o:3:", "o:3:a"]);
    expect(revealFolderIds({ root: 3, folder: "" })).toEqual([]);
  });

  it("tag section groups by kind, marks selected", () => {
    const sec = tagSection(
      [
        { kind: "manual", name: "Foo", count: 2 },
        { kind: "mark", name: "Bar", count: 1 },
      ],
      (ref) => ref === "mark:Bar",
      icons,
    );
    expect(sec.nodes.map((n) => n.id)).toEqual(["tk:manual", "tk:mark"]);
    expect(sec.nodes[0].selectable).toBe(false);
    expect(sec.nodes[1].children?.[0]).toMatchObject({ id: "t:mark:Bar", checked: true });
    expect(sec.nodes[0].children?.[0].checked).toBe(false);
  });
});
