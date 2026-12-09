import {
  AuthProvidersManageScope,
  ClaudeSettings,
  type EnvironmentId,
  ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { resolveAdvisor } from "./advisorState";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { formatMockTokens, MockBlock } from "./MockBlock";

// shortcut: names follow today's aliases, update them when Claude's models move on.
const ADVISORS = [
  { value: "opus", name: "Opus 5.5" },
  { value: "fable", name: "Fable 5.2" },
  { value: "sonnet", name: "Sonnet 5.5" },
] as const;

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);

export interface ClaudeControlsRef {
  readonly providerInstanceId: ProviderInstanceId;
  readonly autoCompactThreshold: number | null;
  /** A change restarts the provider's sessions, so it waits for this thread to be idle. */
  readonly busy: boolean;
  /** What the instance's saved Claude config gives new sessions, when the server could tell. */
  readonly savedAdvisor: ServerProvider["advisor"];
}

export function ThreadDetailsAgentControls({
  environmentId,
  controls,
}: {
  readonly environmentId: EnvironmentId;
  readonly controls: ClaudeControlsRef;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const settings = useEnvironmentSettings(environmentId);
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  // The default instance has no entry until something about it changes.
  const instance = settings.providerInstances[controls.providerInstanceId] ?? {
    driver: ProviderDriverKind.make("claudeAgent"),
  };
  const config = Option.getOrNull(decodeClaudeSettings(instance.config ?? {}));
  if (config === null) return null;
  const disabled = !canManage || controls.busy;
  const save = (change: Partial<Pick<ClaudeSettings, "autoCompact" | "advisorModel">>) => {
    const next = { ...instance, config: { ...(instance.config as object), ...change } };
    void persist(
      { operation: "upsert", instanceId: controls.providerInstanceId, instance: next },
      {},
    );
  };

  const autoOn = config.autoCompact !== "off";
  const advisor = resolveAdvisor(config.advisorModel, controls.savedAdvisor);
  const advisorOn = advisor.on === true;
  const advisorUnknown = advisor.on === null;
  const autoHint = !autoOn
    ? gt({ context: "auto-compact is switched off" })`Off`
    : controls.autoCompactThreshold !== null
      ? gt`At ${{ tokens: formatMockTokens(controls.autoCompactThreshold, locale) }}`
      : gt`Claude default`;
  const modelHint = advisorUnknown
    ? gt`Follows your Claude settings`
    : !advisorOn
      ? config.advisorModel === "off"
        ? gt`Advisor off`
        : gt`Off in your Claude settings`
      : advisor.alias
        ? {
            opus: gt({ context: "advisor model trait" })`Balanced`,
            fable: gt`Deepest · priciest`,
            sonnet: gt({ context: "advisor model trait" })`Fastest`,
          }[advisor.alias]
        : advisor.modelName;

  return (
    <MockBlock title={gt`Agent controls`}>
      <Row
        label={gt`Auto-compact`}
        hint={autoHint}
        checked={autoOn}
        disabled={disabled}
        onToggle={() => save({ autoCompact: autoOn ? "off" : "on" })}
      />
      <Row
        label={gt`Advisor`}
        hint={advisorUnknown ? gt`Default` : gt`Reviews plans`}
        checked={advisorOn}
        unset={advisorUnknown}
        disabled={disabled}
        onToggle={() => save({ advisorModel: advisorOn || advisorUnknown ? "off" : "opus" })}
      />
      <div className={cn("flex flex-col gap-1.5", advisor.on === false && "opacity-40")}>
        <span className="text-mk-muted">{gt`Advisor model`}</span>
        <div className="grid grid-cols-3 gap-1 rounded-mk-9 bg-mk-chip p-0.75">
          {ADVISORS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={advisor.alias === option.value}
              disabled={disabled || advisor.on === false}
              onClick={() => save({ advisorModel: option.value })}
              className={cn(
                "h-7.5 cursor-pointer rounded-mk-7 font-medium disabled:cursor-default",
                advisor.alias === option.value ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
              )}
            >
              {option.name}
            </button>
          ))}
        </div>
        <span className="text-mk-11 text-mk-muted">{modelHint}</span>
      </div>
    </MockBlock>
  );
}

function Row(props: {
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  /** Neither on nor off: Claude's own default decides. */
  readonly unset?: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="font-medium">{props.label}</span>
        <span className="text-mk-11 text-mk-muted">{props.hint}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={props.checked}
        aria-label={props.label}
        disabled={props.disabled}
        onClick={props.onToggle}
        className={cn(
          "flex h-5 w-9 shrink-0 cursor-pointer rounded-full p-0.5 disabled:cursor-default disabled:opacity-60",
          props.checked
            ? "justify-end bg-mk-accent"
            : props.unset
              ? "justify-center bg-mk-off"
              : "justify-start bg-mk-off",
        )}
      >
        <span className="size-4 rounded-full" style={{ background: "#ffffff" }} />
      </button>
    </div>
  );
}
