/** Organizer nav sidebar sections (pure): folder tree per root + tag groups as toggle filters. */
import type { FolderEntry, Root } from "./api";
import type { FilterState } from "./filters";
import { buildPathTree, pathAncestors, type SidebarNode, type SidebarSection } from "../sidebar/model";
import { groupVocabulary, tagRef, type TagVocab } from "../tags";

export const ALL_FOLDERS_ID = "o:all";
export const TAG_PREFIX = "t:";
const TAG_KIND_PREFIX = "tk:";

type Icons = Record<string, string>;

function basename(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function folderNodeId(root: number, folder: string): string {
  return "o:" + root + ":" + folder;
}

/** "o:3:a/b" -> {root: 3, folder: "a/b"}; ALL / unknown -> root null. */
export function parseFolderNodeId(id: string): { root: number | null; folder: string } {
  const m = /^o:(\d+):(.*)$/.exec(id);
  if (!m) return { root: null, folder: "" };
  return { root: Number(m[1]), folder: m[2] };
}

export function folderSection(roots: Root[], folders: FolderEntry[], icons: Icons): SidebarSection {
  const nodes: SidebarNode[] = [{ id: ALL_FOLDERS_ID, label: "Alle Ordner", icon: icons.grid }];
  for (const r of roots) {
    const prefix = "o:" + r.id + ":";
    const children = buildPathTree(
      folders.filter((f) => f.root_id === r.id && f.folder).map((f) => ({ path: f.folder, count: f.count })),
      prefix,
      icons.folder,
    );
    nodes.push({
      id: prefix,
      label: basename(r.path),
      title: r.path + (r.available ? "" : " (nicht erreichbar)"),
      icon: icons.folder,
      count: r.count,
      children: children.length ? children : undefined,
      hasChildren: children.length > 0,
      cls: r.available ? "" : "sb-unavailable",
    });
  }
  return { id: "folders", label: "Ordner", nodes, actions: [{ id: "roots", icon: icons.edit || icons.folder, title: "Ordner verwalten" }] };
}

export function tagSection(vocab: TagVocab[], selected: (ref: string) => boolean, icons: Icons): SidebarSection {
  const nodes: SidebarNode[] = groupVocabulary(vocab).map((g) => ({
    id: TAG_KIND_PREFIX + g.kind,
    label: g.label,
    count: g.items.length,
    selectable: false,
    hasChildren: g.items.length > 0,
    children: g.items.map((v) => {
      const ref = tagRef(v.kind, v.name);
      return { id: TAG_PREFIX + ref, label: v.name, count: v.count, checked: selected(ref), icon: icons.tag };
    }),
  }));
  return { id: "tags", label: "Tags", nodes, emptyText: "Noch keine Tags" };
}

export function activeFolderId(st: Pick<FilterState, "root" | "folder">): string {
  return st.root === null ? ALL_FOLDERS_ID : folderNodeId(st.root, st.folder);
}

/** Root node + folder ancestors of the active folder. */
export function revealFolderIds(st: Pick<FilterState, "root" | "folder">): string[] {
  if (st.root === null || !st.folder) return [];
  return [folderNodeId(st.root, "")].concat(pathAncestors(st.folder).map((p) => folderNodeId(st.root as number, p)));
}
