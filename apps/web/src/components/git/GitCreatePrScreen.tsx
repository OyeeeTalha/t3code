import {
  AuthSourceControlWriteScope,
  type GitWorkspacePrSection,
  type GitWorkspaceWritePrInput,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BoldIcon,
  CodeIcon,
  HeadingIcon,
  ImageIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import {
  Menu,
  MenuCheckboxItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import { GitBranchDiff } from "./GitBranchDiff";
import { reportGitResult } from "./gitActions";
import { GitHeader, type GitScreenProps } from "./GitHeader";
import { applyMarkdownTool, type MarkdownTool } from "./markdownEdit";
import { useGitContext } from "./useGitContext";

const SECTIONS: ReadonlyArray<GitWorkspacePrSection> = [
  "summary",
  "changes",
  "testing",
  "screenshots",
  "risks",
  "rollout",
  "checklist",
];
const SECTION_LABEL = "text-mk-11 tracking-wider text-mk-muted uppercase";
const SEGMENT = "flex gap-0.5 rounded-mk-9 bg-mk-chip p-0.75";

const toggled = <T,>(set: ReadonlySet<T>, value: T): Set<T> => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

type Source = "commits" | "diff" | "threads" | "issue" | "template";

export function GitCreatePrScreen({ environmentId, cwd }: GitScreenProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const [base, setBase] = useState<string | null>(null);
  const draftInfo = useEnvironmentQuery(
    gitWorkspaceEnvironment.prDraft({
      environmentId,
      input: { cwd, ...(base ? { base } : {}) },
    }),
  );
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const writePr = useAtomCommand(gitWorkspaceEnvironment.writePr, { reportFailure: false });
  const createPr = useAtomCommand(gitWorkspaceEnvironment.createPr, { reportFailure: false });
  const { threads, project } = useGitContext(environmentId, cwd);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [typedTitle, setTitle] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [view, setView] = useState<"write" | "preview" | "split">("split");
  const [sections, setSections] = useState<ReadonlySet<GitWorkspacePrSection>>(
    () => new Set(["summary", "changes", "testing", "risks"]),
  );
  const [length, setLength] = useState<GitWorkspaceWritePrInput["length"]>("normal");
  const [skipped, setSkipped] = useState<ReadonlySet<Source>>(new Set());
  const [chat, setChat] = useState<ReadonlyArray<{ id: number; mine: boolean; text: string }>>([]);
  const [ask, setAsk] = useState("");
  const [asDraft, setAsDraft] = useState(true);
  const [reviewers, setReviewers] = useState<ReadonlySet<string>>(new Set());
  const [labels, setLabels] = useState<ReadonlySet<string>>(new Set());
  const [writing, setWriting] = useState(false);
  const [creating, setCreating] = useState(false);

  const info = draftInfo.data;
  const commits = info?.commits ?? [];
  const title = typedTitle ?? (commits.length === 1 ? commits[0]!.subject : "");
  const thread = info?.branch
    ? threads
        .filter((candidate) => candidate.branch === info.branch)
        .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)))[0]
    : undefined;
  const issue = commits.map((commit) => /(?:^|\s)#(\d+)\b/.exec(commit.subject)?.[1]).find(Boolean);
  const sources: ReadonlyArray<{ id: Source; label: string }> = [
    { id: "commits", label: gt`${commits.length} commits` },
    { id: "diff", label: gt`Diff` },
    ...(thread ? [{ id: "threads" as const, label: gt`Agent thread` }] : []),
    ...(issue ? [{ id: "issue" as const, label: `#${issue}` }] : []),
    ...(info?.hasTemplate ? [{ id: "template" as const, label: gt`PR template` }] : []),
  ];
  const uses = (id: Source) => !skipped.has(id);
  const words = body.split(/\s+/).filter(Boolean).length;
  const ready = canWrite && info !== null && info !== undefined && commits.length > 0;

  const say = (mine: boolean, text: string) =>
    setChat((current) => [...current, { id: (current.at(-1)?.id ?? 0) + 1, mine, text }].slice(-4));

  const write = async (request?: string, extra?: GitWorkspacePrSection) => {
    if (!info) return;
    const wanted = SECTIONS.filter((section) => sections.has(section) || section === extra);
    if (wanted.length === 0) return;
    if (extra) setSections(new Set(wanted));
    if (request) say(true, request);
    setWriting(true);
    const result = await writePr({
      environmentId,
      input: {
        cwd,
        base: info.base,
        sections: wanted,
        length,
        useCommits: uses("commits"),
        useDiff: uses("diff"),
        useTemplate: info.hasTemplate && uses("template"),
        ...(thread && uses("threads") ? { threadId: thread.id } : {}),
        ...(issue && uses("issue") ? { issue: Number(issue) } : {}),
        ...(request && body ? { revise: { title, body: body.slice(0, 15_000), request } } : {}),
      },
    });
    setWriting(false);
    if (!reportGitResult(result, gt`Could not write the description`)) return;
    if (result._tag === "Success") {
      setTitle(result.value.title);
      setBody(result.value.body);
      say(false, request ? `✓ ${gt`Updated`}` : `✓ ${gt`Drafted from ${commits.length} commits`}`);
    }
  };

  const create = async () => {
    if (!info || !project) return;
    setCreating(true);
    const result = await createPr({
      environmentId,
      input: {
        cwd,
        projectId: project.id,
        base: info.base,
        title: title.trim(),
        body,
        draft: asDraft,
        labels: [...labels],
        reviewers: [...reviewers],
      },
    });
    setCreating(false);
    if (!reportGitResult(result, gt`Could not create the pull request`)) return;
    if (result._tag !== "Success") return;
    const { existing, missed, number, url } = result.value;
    toastManager.add({
      type: missed.length > 0 ? "warning" : "success",
      title: existing ? gt`This branch already has a pull request` : gt`Pull request created`,
      description:
        missed.length > 0 ? gt`Could not apply: ${missed.join(", ")}` : (url ?? undefined),
    });
    if (number !== null) {
      void navigate({
        to: "/git",
        search: { env: environmentId, cwd, tab: "pulls", pr: number },
        replace: true,
      });
    }
  };

  const applyTool = (tool: MarkdownTool) => {
    const node = editor.current;
    if (!node) return;
    const next = applyMarkdownTool(body, node.selectionStart, node.selectionEnd, tool);
    setBody(next.text);
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(next.start, next.end);
    });
  };
  const tools: ReadonlyArray<{ tool: MarkdownTool; label: string; icon: ReactNode }> = [
    { tool: "heading", label: gt`Heading`, icon: <HeadingIcon className="size-3.5" /> },
    { tool: "bold", label: gt`Bold`, icon: <BoldIcon className="size-3.5" /> },
    { tool: "code", label: gt`Code`, icon: <CodeIcon className="size-3.5" /> },
    { tool: "list", label: gt`List`, icon: <ListIcon className="size-3.5" /> },
    { tool: "task", label: gt`Task list`, icon: <ListChecksIcon className="size-3.5" /> },
    { tool: "link", label: gt`Link`, icon: <LinkIcon className="size-3.5" /> },
    { tool: "image", label: gt`Image`, icon: <ImageIcon className="size-3.5" /> },
  ];
  const viewLabel = { write: gt`Write`, preview: gt`Preview`, split: gt`Split` };
  const lengthLabel = { short: gt`Short`, normal: gt`Normal`, detailed: gt`Detailed` };
  const sectionName: Record<GitWorkspacePrSection, string> = {
    summary: gt`Summary`,
    changes: gt`Changes`,
    testing: gt`Testing`,
    screenshots: gt`Screenshots`,
    risks: gt`Risks`,
    rollout: gt`Rollout`,
    checklist: gt`Checklist`,
  };
  const labelColor = new Map(info?.labels.map((label) => [label.name, label.color]));

  return (
    <>
      <GitHeader
        environmentId={environmentId}
        cwd={cwd}
        tab="newPr"
        repository={info?.repository ?? ""}
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-mk-rule px-5 py-3">
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                aria-label={gt`Base branch`}
                className="cursor-pointer rounded-mk-6 border border-mk-blue px-2.25 py-0.75 font-mk-mono text-mk-12 text-mk-blue"
              />
            }
          >
            {info?.base ?? "…"}
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuRadioGroup value={info?.base ?? ""} onValueChange={setBase}>
              {info?.bases.map((name) => (
                <MenuRadioItem key={name} value={name}>
                  {name}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
        <ArrowLeftIcon aria-hidden className="size-4 text-mk-muted" />
        <span className="rounded-mk-6 border border-mk-accent px-2.25 py-0.75 font-mk-mono text-mk-12 text-mk-accent">
          {info ? (info.branch ?? gt`detached`) : "…"}
        </span>
        {info?.canMerge === true ? (
          <span className="rounded-full bg-mk-green/12 px-2.25 py-0.75 text-mk-12 text-mk-green">
            ✓ {gt`Can merge`}
          </span>
        ) : info?.canMerge === false ? (
          <span className="rounded-full bg-mk-red/12 px-2.25 py-0.75 text-mk-12 text-mk-red">
            {gt`Has conflicts`}
          </span>
        ) : null}
        {info ? (
          <span className="ml-auto flex flex-wrap gap-1.5 font-mk-mono text-mk-11h">
            {[
              { id: "commits", text: gt`${commits.length} commits`, tone: "text-mk-fg-2" },
              { id: "files", text: gt`${info.files} files`, tone: "text-mk-fg-2" },
              { id: "added", text: `+${info.additions}`, tone: "text-mk-green" },
              { id: "removed", text: `−${info.deletions}`, tone: "text-mk-red" },
              ...(info.agents.length > 0
                ? [
                    {
                      id: "agents",
                      text: `✦ ${gt`${info.agents.length} agents`}`,
                      tone: "text-mk-purple",
                    },
                  ]
                : []),
            ].map((stat) => (
              <span
                key={stat.id}
                className={cn("rounded-full bg-mk-chip px-2.25 py-0.75", stat.tone)}
              >
                {stat.text}
              </span>
            ))}
          </span>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-wrap overflow-y-auto">
        <main className="flex min-w-0 grow-999 basis-155 flex-col gap-3 px-5 pt-4 pb-6">
          {draftInfo.error ? <p className="text-mk-red">{draftInfo.error}</p> : null}
          {info && commits.length === 0 ? (
            <p className="text-mk-muted">
              {gt`This branch has no commits that ${info.base} does not.`}
            </p>
          ) : null}
          <label className="flex flex-col gap-1.25">
            <span className="text-mk-11 text-mk-muted">{gt`Title`}</span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="h-10.5 rounded-mk-10 border border-mk-line-2 bg-mk-bg px-3 text-mk-16 font-semibold text-mk-fg outline-none focus-visible:border-mk-accent"
            />
          </label>
          <div className="shrink-0 overflow-hidden rounded-mk-12 border border-mk-line-2 bg-mk-bg">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-mk-line bg-mk-card px-2 py-1.5">
              <div role="tablist" className="flex gap-0.5 rounded-mk-8 bg-mk-code p-0.5">
                {(["write", "preview", "split"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={view === value}
                    onClick={() => setView(value)}
                    className={cn(
                      "h-6.5 cursor-pointer rounded-mk-6 px-3 text-mk-12",
                      view === value ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
                    )}
                  >
                    {viewLabel[value]}
                  </button>
                ))}
              </div>
              <div className="ml-auto flex gap-0.5">
                {tools.map((entry) => (
                  <button
                    key={entry.tool}
                    type="button"
                    aria-label={entry.label}
                    disabled={view === "preview"}
                    onClick={() => applyTool(entry.tool)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-mk-6 text-mk-fg-3 disabled:opacity-40"
                  >
                    {entry.icon}
                  </button>
                ))}
              </div>
            </div>
            <div className={cn("grid min-h-115", view === "split" ? "grid-cols-2" : "grid-cols-1")}>
              {view === "preview" ? null : (
                <textarea
                  ref={editor}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  aria-label={gt`Description`}
                  className="min-h-115 resize-y border-r border-mk-line bg-transparent p-3.5 font-mk-mono text-mk-12h leading-relaxed text-mk-fg-2 outline-none"
                />
              )}
              {view === "write" ? null : (
                <div className="mk-markdown min-w-0 px-4.5 py-3.5">
                  <ChatMarkdown text={body} cwd={cwd} environmentId={environmentId} />
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center">
              {[...reviewers].map((login) => (
                <span
                  key={login}
                  role="img"
                  aria-label={login}
                  className="-mr-1.5 flex size-7 items-center justify-center rounded-full border-2 border-mk-code bg-mk-fg-2 text-mk-11 font-semibold text-mk-on-accent uppercase"
                >
                  {login.slice(0, 1)}
                </span>
              ))}
              <PickMenu
                label={gt`Add reviewer`}
                options={info?.reviewers ?? []}
                picked={reviewers}
                onToggle={(login) => setReviewers(toggled(reviewers, login))}
                className="ml-2.5 size-7 rounded-full"
              >
                +
              </PickMenu>
            </div>
            {[...labels].map((name) => (
              <span
                key={name}
                className="flex items-center gap-1.5 rounded-full bg-mk-chip-2 px-2.25 py-0.75 text-mk-11 text-mk-fg-2"
              >
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: `#${labelColor.get(name)}` }}
                />
                {name}
              </span>
            ))}
            {info && info.labels.length > 0 ? (
              <PickMenu
                label={gt`Add label`}
                options={info.labels.map((label) => label.name)}
                picked={labels}
                onToggle={(name) => setLabels(toggled(labels, name))}
                className="h-6 rounded-full px-2.25 text-mk-11"
              >
                + {gt`Label`}
              </PickMenu>
            ) : null}
            <div className="ml-auto flex items-center gap-2.5">
              <span className="text-mk-12 text-mk-muted">{gt`Draft`}</span>
              <button
                type="button"
                role="switch"
                aria-checked={asDraft}
                aria-label={gt`Create as draft`}
                onClick={() => setAsDraft(!asDraft)}
                className={cn(
                  "flex h-5 w-8.5 cursor-pointer rounded-full p-0.5",
                  asDraft ? "justify-end bg-mk-accent" : "justify-start bg-mk-off",
                )}
              >
                <span className="size-4 rounded-full bg-white" />
              </button>
              <button
                type="button"
                disabled={!ready || !project || creating || writing || title.trim() === ""}
                onClick={() => void create()}
                className="h-9.5 cursor-pointer rounded-mk-10 bg-mk-green px-4.5 font-bold text-mk-on-accent disabled:cursor-default disabled:opacity-50"
              >
                {asDraft ? gt`Create draft PR` : gt`Create PR`}
              </button>
            </div>
          </div>
          {info && commits.length > 0 ? (
            <GitBranchDiff
              key={info.base}
              environmentId={environmentId}
              cwd={cwd}
              base={info.base}
            />
          ) : null}
        </main>

        <aside
          aria-label={gt`Co-writer`}
          className="flex min-w-0 grow basis-85 flex-col gap-4 border-l border-mk-rule bg-mk-aside p-4"
        >
          <div className="flex items-center gap-2">
            <span className="flex size-6.5 items-center justify-center rounded-mk-8 bg-mk-purple font-bold text-mk-on-accent">
              ✦
            </span>
            <h2 className="text-mk-14 font-semibold">{gt`Co-writer`}</h2>
            <span className="ml-auto text-mk-11 text-mk-muted">{gt`${words} words`}</span>
          </div>
          <button
            type="button"
            disabled={!ready || writing || sections.size === 0}
            onClick={() => void write()}
            className="h-10 cursor-pointer rounded-mk-10 bg-mk-purple font-bold text-mk-on-accent disabled:cursor-default disabled:opacity-50"
          >
            ✦{" "}
            {writing
              ? gt`Writing`
              : body
                ? gt`Redraft from commits`
                : gt`Draft from ${commits.length} commits`}
          </button>

          <div className="flex flex-col gap-2">
            <span className={SECTION_LABEL}>{gt`Sections`}</span>
            <div className="flex flex-wrap gap-1.5">
              {SECTIONS.map((section) => {
                const on = sections.has(section);
                return (
                  <button
                    key={section}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSections(toggled(sections, section))}
                    className={cn(
                      "h-7 cursor-pointer rounded-full border px-2.75 text-mk-12",
                      on
                        ? "border-mk-purple-line bg-mk-purple/14 text-mk-purple-fg"
                        : "border-mk-line-2 text-mk-muted",
                    )}
                  >
                    {on ? "✓" : "+"} {sectionName[section]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className={SECTION_LABEL}>{gt`Length`}</span>
            <div className={SEGMENT}>
              {(["short", "normal", "detailed"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={length === value}
                  onClick={() => setLength(value)}
                  className={cn(
                    "h-6.5 flex-1 cursor-pointer rounded-mk-7 text-mk-12",
                    length === value ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
                  )}
                >
                  {lengthLabel[value]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className={SECTION_LABEL}>{gt`Reads from`}</span>
            <div className="flex flex-wrap gap-1.5">
              {sources.map((source) => (
                <button
                  key={source.id}
                  type="button"
                  aria-pressed={uses(source.id)}
                  onClick={() => setSkipped(toggled(skipped, source.id))}
                  className={cn(
                    "h-6.5 cursor-pointer rounded-mk-7 border px-2.5 text-mk-11h",
                    uses(source.id) ? "border-mk-off text-mk-fg" : "border-mk-line text-mk-grip",
                  )}
                >
                  {uses(source.id) ? "✓" : "○"} {source.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-mk-12 border border-mk-line bg-mk-bg p-3">
            {chat.map((message) => (
              <div
                key={message.id}
                className={cn(
                  "max-w-[88%] rounded-mk-10 px-2.5 py-1.75 text-mk-12 leading-snug",
                  message.mine
                    ? "self-end bg-mk-raised text-mk-fg"
                    : "self-start bg-mk-purple/12 text-mk-purple-fg",
                )}
              >
                {message.text}
              </div>
            ))}
            <form
              className="mt-1 flex gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                const request = ask.trim();
                if (!request || !ready || writing) return;
                setAsk("");
                void write(request);
              }}
            >
              <input
                type="text"
                value={ask}
                onChange={(event) => setAsk(event.target.value)}
                aria-label={gt`Ask Claude to edit the description`}
                placeholder={gt`Ask for an edit…`}
                className="h-8 min-w-0 flex-1 rounded-mk-8 border border-mk-line-2 bg-mk-code px-2.5 text-mk-12 text-mk-fg outline-none focus-visible:border-mk-accent"
              />
              <button
                type="submit"
                aria-label={gt`Send`}
                disabled={!ready || writing || ask.trim() === ""}
                className="flex size-8 cursor-pointer items-center justify-center rounded-mk-8 bg-mk-purple text-mk-on-accent disabled:opacity-50"
              >
                <ArrowRightIcon className="size-3.5" />
              </button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {[
                {
                  id: "rollout",
                  label: gt`Add rollout`,
                  run: () => write("Add a rollout plan", "rollout"),
                },
                { id: "shorter", label: gt`Shorter`, run: () => write("Make it shorter") },
                {
                  id: "checklist",
                  label: gt`Add checklist`,
                  run: () => write("Add a checklist", "checklist"),
                },
              ].map((quick) => (
                <button
                  key={quick.id}
                  type="button"
                  disabled={!ready || writing || body === ""}
                  onClick={() => void quick.run()}
                  className="h-6 cursor-pointer rounded-full border border-mk-purple-line px-2.25 text-mk-11 text-mk-purple disabled:opacity-50"
                >
                  {quick.label}
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

function PickMenu({
  label,
  options,
  picked,
  onToggle,
  className,
  children,
}: {
  readonly label: string;
  readonly options: ReadonlyArray<string>;
  readonly picked: ReadonlySet<string>;
  readonly onToggle: (value: string) => void;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <Menu>
      <MenuTrigger
        disabled={options.length === 0}
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(
              "cursor-pointer border border-dashed border-mk-off text-mk-muted disabled:cursor-default disabled:opacity-50",
              className,
            )}
          />
        }
      >
        {children}
      </MenuTrigger>
      <MenuPopup align="start">
        {options.map((option) => (
          <MenuCheckboxItem
            key={option}
            checked={picked.has(option)}
            onCheckedChange={() => onToggle(option)}
          >
            {option}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
