export interface GraphRow {
  /** The node's lane, clamped to the three the column has room for. */
  readonly lane: number;
  readonly x: number;
  readonly segments: ReadonlyArray<{ readonly lane: number; readonly d: string }>;
}

const clamp = (lane: number) => Math.min(lane, 2);
const laneX = (lane: number) => 12 + 16 * clamp(lane);

/** Lays out commits listed children first, as `git log --topo-order` writes them. */
export function layoutCommitGraph(
  commits: ReadonlyArray<{ readonly sha: string; readonly parents: ReadonlyArray<string> }>,
): GraphRow[] {
  // The commit each lane is waiting to reach.
  const lanes: Array<string | null> = [];
  const free = () => {
    const index = lanes.indexOf(null);
    return index === -1 ? lanes.length : index;
  };
  return commits.map(({ sha, parents }) => {
    const incoming = lanes.flatMap((waiting, index) => (waiting === sha ? [index] : []));
    const lane = incoming[0] ?? free();
    const x = laneX(lane);
    const segments: Array<{ lane: number; d: string }> = [];
    lanes.forEach((waiting, index) => {
      if (waiting === null) return;
      const from = laneX(index);
      segments.push({
        lane: clamp(index),
        d:
          waiting !== sha
            ? `M${from} 0V40`
            : from === x
              ? `M${x} 0V20`
              : `M${from} 0C${from} 10 ${x} 10 ${x} 20`,
      });
    });
    for (const index of incoming) lanes[index] = null;
    const [first, ...others] = parents;
    lanes[lane] = first ?? null;
    if (first !== undefined) segments.push({ lane: clamp(lane), d: `M${x} 20V40` });
    for (const parent of others) {
      let target = lanes.indexOf(parent);
      if (target === -1) {
        target = free();
        lanes[target] = parent;
      }
      const to = laneX(target);
      segments.push({ lane: clamp(target), d: `M${to} 40C${to} 28 ${x} 32 ${x} 20` });
    }
    return { lane: clamp(lane), x, segments };
  });
}
