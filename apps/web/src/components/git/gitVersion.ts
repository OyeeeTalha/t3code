import { useEffect, useEffectEvent, useRef } from "react";
import { create } from "zustand";

const useVersion = create(() => ({ version: 0 }));
const bump = () => useVersion.setState(({ version }) => ({ version: version + 1 }));

/**
 * Re-reads a query after any workspace panel changes the repository. Returns the
 * function that announces such a change.
 */
export function useGitRefresh(refresh: () => void) {
  const version = useVersion((state) => state.version);
  const seen = useRef(version);
  const run = useEffectEvent(refresh);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refetches server data after another panel changed the repository
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    run();
  }, [version]);
  return bump;
}
