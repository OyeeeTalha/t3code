import type { ClientSettings } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type BooleanSetting = {
  [K in keyof ClientSettings]: ClientSettings[K] extends boolean ? K : never;
}[keyof ClientSettings];

/** Screens this fork adds on top of T3 Code, each with an off switch. */
const FEATURES: ReadonlyArray<{ key: BooleanSetting; title: string; description: string }> = [
  {
    key: "gitHistory",
    title: msg("Git history"),
    description: msg("Commit graph with checks, agent commits and file diffs."),
  },
  {
    key: "gitChanges",
    title: msg("Git changes"),
    description: msg("Stage files and hunks, then commit with a written message."),
  },
  {
    key: "gitConflicts",
    title: msg("Merge conflicts"),
    description: msg("Choose a side for each conflict, then continue or abort."),
  },
  {
    key: "gitPullRequests",
    title: msg("Pull request review"),
    description: msg("Merge readiness, files, checks and comments in one place."),
  },
  {
    key: "gitCreatePr",
    title: msg("New pull request"),
    description: msg("Write a description with a co-writer, pick reviewers and open it."),
  },
  {
    key: "usageDashboard",
    title: msg("New usage page"),
    description: msg("Summary cards, daily tokens, cache efficiency and top threads."),
  },
];

export function ForkFeatureSettings() {
  const gt = useGT();
  const m = useMessages();
  const settings = useClientSettings();
  return (
    <SettingsSection id="fork-features" title={gt`Fork features`}>
      {FEATURES.map(({ key, title, description }) => (
        <SettingsRow
          key={key}
          title={m(title)}
          description={m(description)}
          devicePreference
          control={
            <Switch
              checked={settings[key]}
              onCheckedChange={(checked) => updateClientSettings({ [key]: checked })}
              aria-label={m(title)}
            />
          }
        />
      ))}
    </SettingsSection>
  );
}
