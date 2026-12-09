import { T, useMessages } from "gt-react";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { MenuCheckboxItem, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator } from "../ui/menu";
import {
  isDefaultThreadDetailsOrder,
  isDefaultThreadDetailsVisibility,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  RESET_THREAD_DETAILS_ITEMS,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
} from "./threadDetailsItems";

/** Menu body that shows and hides thread details items. The card's context menu and Settings share it. */
export function ThreadDetailsItemsMenuItems() {
  const visibility = useClientSettings(resolveThreadDetailsVisibility);
  const order = useClientSettings(resolveThreadDetailsOrder);
  const m = useMessages();
  const headers = useClientSettings((settings) => settings.threadDetailsBlockHeaders);
  const agentsTab = useClientSettings((settings) => settings.threadDetailsAgentsTab);
  const layout = useClientSettings((settings) => settings.threadDetailsLayout);
  return (
    <>
      <MenuGroup>
        <MenuGroupLabel>
          <T>Show in thread details</T>
        </MenuGroupLabel>
        {THREAD_DETAILS_ITEMS.map((item) => (
          <MenuCheckboxItem
            key={item.id}
            checked={visibility[item.id]}
            onCheckedChange={(checked) =>
              updateClientSettings({
                threadDetailsItems: setThreadDetailsItem(getClientSettings(), item, checked),
              })
            }
          >
            {m(item.label)}
          </MenuCheckboxItem>
        ))}
      </MenuGroup>
      <MenuSeparator />
      <MenuCheckboxItem
        checked={headers}
        onCheckedChange={(checked) => updateClientSettings({ threadDetailsBlockHeaders: checked })}
      >
        <T>Block headers and arrows</T>
      </MenuCheckboxItem>
      <MenuCheckboxItem
        checked={layout === "horizontal"}
        onCheckedChange={(checked) =>
          updateClientSettings({ threadDetailsLayout: checked ? "horizontal" : "vertical" })
        }
      >
        <T>Horizontal layout</T>
      </MenuCheckboxItem>
      <MenuCheckboxItem
        checked={agentsTab}
        onCheckedChange={(checked) => updateClientSettings({ threadDetailsAgentsTab: checked })}
      >
        <T>Agents tab</T>
      </MenuCheckboxItem>
      <MenuSeparator />
      <MenuItem
        disabled={
          headers &&
          agentsTab &&
          layout === "vertical" &&
          isDefaultThreadDetailsVisibility(visibility) &&
          isDefaultThreadDetailsOrder(order)
        }
        onClick={() => updateClientSettings(RESET_THREAD_DETAILS_ITEMS)}
      >
        <T>Reset to default</T>
      </MenuItem>
    </>
  );
}
