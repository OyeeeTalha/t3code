import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";

function Check({
  label,
  checked,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm has-disabled:opacity-50">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

/** Deletes a local branch, or a remote one when `remote` is set. */
export function DeleteBranchDialog({
  name,
  remote,
  upstream,
  onClose,
  onDelete,
}: {
  readonly name: string;
  readonly remote: boolean;
  /** The remote branch a local one tracks, such as `origin/main`. */
  readonly upstream: string;
  readonly onClose: () => void;
  readonly onDelete: (options: { force: boolean; withUpstream: boolean }) => void;
}) {
  const gt = useGT();
  const [force, setForce] = useState(false);
  const [withUpstream, setWithUpstream] = useState(false);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Delete ${{ branch: name }}?`}</DialogTitle>
          <DialogDescription>
            {remote
              ? gt`This deletes the branch on the remote, for everyone.`
              : gt`A branch with commits that are not in the current branch needs Force delete.`}
          </DialogDescription>
        </DialogHeader>
        {remote ? null : (
          <DialogPanel>
            <div className="flex flex-col gap-2">
              <Check label={gt`Force delete`} checked={force} onChange={setForce} />
              {upstream ? (
                <Check
                  label={gt`Also delete ${{ branch: upstream }} on the remote`}
                  checked={withUpstream}
                  onChange={setWithUpstream}
                />
              ) : null}
            </div>
          </DialogPanel>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{gt`Cancel`}</Button>
          <Button
            variant="destructive"
            onClick={() => {
              onClose();
              onDelete({ force, withUpstream });
            }}
          >
            {gt`Delete`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export interface PullChoice {
  readonly from: string;
  readonly rebase: boolean;
  readonly noCommit: boolean;
  readonly noFastForward: boolean;
  readonly log: boolean;
}

const remoteOf = (ref: string) => ref.slice(0, ref.indexOf("/"));
const SELECT = "h-8 w-full rounded-md border border-input bg-background px-2 text-sm";

export function PullDialog({
  branch,
  upstream,
  remoteBranches,
  onClose,
  onPull,
}: {
  readonly branch: string;
  readonly upstream: string;
  /** Such as `origin/main`. */
  readonly remoteBranches: ReadonlyArray<string>;
  readonly onClose: () => void;
  readonly onPull: (choice: PullChoice) => void;
}) {
  const gt = useGT();
  const [from, setFrom] = useState(
    () =>
      [upstream, `origin/${branch}`].find((ref) => remoteBranches.includes(ref)) ??
      remoteBranches[0] ??
      "",
  );
  const [commit, setCommit] = useState(true);
  const [log, setLog] = useState(false);
  const [noFastForward, setNoFastForward] = useState(false);
  const [rebase, setRebase] = useState(false);
  const remote = remoteOf(from);
  const remotes = [...new Set(remoteBranches.map(remoteOf))];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Pull`}</DialogTitle>
          <DialogDescription>{gt`Into the local branch ${{ branch }}`}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {gt`Pull from remote`}
              <select
                className={SELECT}
                value={remote}
                onChange={(event) =>
                  setFrom(
                    remoteBranches.find((ref) => remoteOf(ref) === event.target.value) ?? from,
                  )
                }
              >
                {remotes.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {gt`Remote branch`}
              <select
                className={SELECT}
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              >
                {remoteBranches
                  .filter((ref) => remoteOf(ref) === remote)
                  .map((ref) => (
                    <option key={ref} value={ref}>
                      {ref.slice(remote.length + 1)}
                    </option>
                  ))}
              </select>
            </label>
            <Check
              label={gt`Commit merged changes immediately`}
              checked={commit}
              disabled={rebase}
              onChange={setCommit}
            />
            <Check
              label={gt`Include messages from the commits being merged`}
              checked={log}
              disabled={rebase}
              onChange={setLog}
            />
            <Check
              label={gt`Create a new commit even if a fast-forward is possible`}
              checked={noFastForward}
              disabled={rebase}
              onChange={setNoFastForward}
            />
            <Check label={gt`Rebase instead of merge`} checked={rebase} onChange={setRebase} />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{gt`Cancel`}</Button>
          <Button
            disabled={!from}
            onClick={() => {
              onClose();
              onPull({ from, rebase, noCommit: !commit, noFastForward, log });
            }}
          >
            {gt`Pull`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Asks for one line, such as a branch name or a stash message. */
export function TextDialog({
  title,
  description,
  label,
  action,
  required,
  onClose,
  onSubmit,
}: {
  readonly title: string;
  readonly description?: string;
  readonly label: string;
  readonly action: string;
  readonly required: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (value: string) => void;
}) {
  const gt = useGT();
  const [value, setValue] = useState("");
  const ready = !required || value.trim() !== "";
  const submit = () => {
    if (!ready) return;
    onClose();
    onSubmit(value.trim());
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <DialogPanel>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Input
              autoFocus
              aria-label={label}
              placeholder={label}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{gt`Cancel`}</Button>
          <Button disabled={!ready} onClick={submit}>
            {action}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
