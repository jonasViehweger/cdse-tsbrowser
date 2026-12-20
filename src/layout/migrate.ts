interface GridNode {
  type: 'branch' | 'leaf'
  data: GridNode[] | { views: string[]; activeView?: string; id: string }
  size?: number
}

interface Snapshot {
  grid: { root: GridNode }
  panels: Record<string, { contentComponent?: string }>
  activeGroup?: string
  floatingGroups?: { data: { views: string[]; activeView?: string } }[]
  popoutGroups?: { data: { views: string[]; activeView?: string } }[]
}

/**
 * A saved dockview layout without panels this version doesn't have (any more),
 * which dockview can't restore. null if nothing is left.
 */
export function withoutUnknownPanels(saved: unknown, known: Set<string>): unknown {
  const original = saved as Snapshot
  const isUnknown = (id: string) => !known.has(original.panels[id]?.contentComponent ?? '')
  if (!Object.keys(original.panels ?? {}).some(isUnknown)) return original

  const snapshot = JSON.parse(JSON.stringify(original)) as Snapshot
  for (const id of Object.keys(snapshot.panels)) {
    if (isUnknown(id)) delete snapshot.panels[id]
  }
  if (!Object.keys(snapshot.panels).length) return null

  /** Returns whether any panel is left in the group. */
  const prune = (group: { views: string[]; activeView?: string }): boolean => {
    group.views = group.views.filter(id => !isUnknown(id))
    if (group.activeView && isUnknown(group.activeView)) group.activeView = group.views[0]
    return group.views.length > 0
  }
  const groups = new Set<string>()
  const pruneNode = (node: GridNode): boolean => {
    if (Array.isArray(node.data)) {
      node.data = node.data.filter(pruneNode)
      return node.data.length > 0
    }
    if (!prune(node.data)) return false
    groups.add(node.data.id)
    return true
  }

  pruneNode(snapshot.grid.root)
  snapshot.floatingGroups = snapshot.floatingGroups?.filter(g => prune(g.data))
  snapshot.popoutGroups = snapshot.popoutGroups?.filter(g => prune(g.data))
  if (snapshot.activeGroup && !groups.has(snapshot.activeGroup)) delete snapshot.activeGroup
  return snapshot
}
