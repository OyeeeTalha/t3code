import type { ClientSettings } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type BooleanSetting = {
  [K in keyof ClientSettings]: ClientSettings[K] extends boolean ? K : never;
}[keyof ClientSettings];

/** Screens this fork adds on top of T3 Code, each with an off switch. */
const FEATURES: ReadonlyArray<{ key: BooleanSetting; title: string; description: string }> = [];

export function ForkFeatureSettings() {
  const gt = useGT();
  const m = useMessages();
  const settings = useClientSettings();
  if (FEATURES.length === 0) return null;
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
