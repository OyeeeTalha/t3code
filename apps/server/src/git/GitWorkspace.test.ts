import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { branchDiff, overview, runAction } from "./GitWorkspace.ts";

const layer = GitVcsDriver.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-git-workspace-" })),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layer)("GitWorkspace.branchDiff", (it) => {
  it.effect("lists what the branch changes against its base", () =>
    Effect.gen(function* () {
      const git = yield* GitVcsDriver.GitVcsDriver;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const exec = (...args: string[]) =>
        git.execute({ operation: "GitWorkspace.test", cwd, args, timeoutMs: 10_000 });
      const write = (name: string, text: string) => fs.writeFileString(path.join(cwd, name), text);
      yield* exec("init", "-b", "main");
      yield* exec("config", "user.email", "test@test.com");
      yield* exec("config", "user.name", "Test");
      yield* write("a.txt", "one\n");
      yield* exec("add", ".");
      yield* exec("commit", "-m", "base");
      yield* exec("checkout", "-b", "feature");
      yield* write("a.txt", "one\ntwo\n");
      yield* write("b.txt", "new\n");
      yield* exec("add", ".");
      yield* exec("commit", "-m", "change");

      const diff = yield* branchDiff({ cwd, base: "main" });
      assert.deepStrictEqual(diff.files, [
        { path: "a.txt", additions: 1, deletions: 0 },
        { path: "b.txt", additions: 1, deletions: 0 },
      ]);
      assert.strictEqual(diff.path, "a.txt");
      assert.include(diff.patch, "+two");

      const other = yield* branchDiff({ cwd, base: "main", path: "b.txt" });
      assert.include(other.patch, "+new");
      assert.deepStrictEqual(yield* branchDiff({ cwd, base: "missing" }), {
        files: [],
        path: null,
        patch: "",
      });
    }).pipe(Effect.scoped),
  );
});

it.layer(layer)("GitWorkspace branches", (it) => {
  it.effect("merges a remote branch and fast-forwards one that is not checked out", () =>
    Effect.gen(function* () {
      const git = yield* GitVcsDriver.GitVcsDriver;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const origin = path.join(root, "origin.git");
      const cwd = path.join(root, "work");
      const exec = (dir: string, ...args: string[]) =>
        git.execute({ operation: "GitWorkspace.test", cwd: dir, args, timeoutMs: 10_000 });
      const commit = (name: string) =>
        Effect.gen(function* () {
          yield* fs.writeFileString(path.join(cwd, name), name);
          yield* exec(cwd, "add", ".");
          yield* exec(cwd, "commit", "-m", name);
        });
      yield* exec(root, "init", "--bare", "-b", "main", origin);
      yield* exec(root, "clone", origin, cwd);
      yield* exec(cwd, "config", "user.email", "test@test.com");
      yield* exec(cwd, "config", "user.name", "Test");
      yield* exec(cwd, "checkout", "-b", "main");
      yield* commit("base");
      yield* exec(cwd, "push", "-u", "origin", "main");
      yield* exec(cwd, "checkout", "-b", "other");
      yield* commit("from-other");
      yield* exec(cwd, "push", "-u", "origin", "other");
      yield* exec(cwd, "reset", "--hard", "HEAD~1");
      yield* exec(cwd, "checkout", "main");

      const before = yield* overview({ cwd });
      assert.includeMembers([...before.remoteBranches], ["origin/main", "origin/other"]);
      assert.strictEqual(before.conflicts, 0);

      yield* runAction({ cwd, action: { kind: "updateBranch", name: "other" } });
      yield* runAction({ cwd, action: { kind: "merge", ref: "refs/remotes/origin/other" } });
      assert.isTrue(yield* fs.exists(path.join(cwd, "from-other")));
      const after = yield* overview({ cwd });
      assert.strictEqual(after.branches.find((branch) => branch.name === "other")?.behind, 0);

      yield* exec(cwd, "checkout", "-b", "clash", "main~1");
      yield* fs.writeFileString(path.join(cwd, "from-other"), "different");
      yield* exec(cwd, "add", ".");
      yield* exec(cwd, "commit", "-m", "clash");
      yield* runAction({ cwd, action: { kind: "merge", ref: "refs/heads/main" } });
      assert.strictEqual((yield* overview({ cwd })).conflicts, 1);

      yield* exec(cwd, "merge", "--abort");
      yield* exec(cwd, "checkout", "main");
      // `clash` holds a commit that is merged nowhere, so only force deletes it.
      const refused = yield* runAction({
        cwd,
        action: { kind: "deleteBranch", name: "clash", force: false },
      }).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "GitCommandError");
      yield* runAction({ cwd, action: { kind: "deleteBranch", name: "clash", force: true } });

      // Being pushed does not make a branch safe to delete: its remote copy may go next.
      yield* exec(cwd, "checkout", "-b", "pushed", "main");
      yield* commit("only-on-pushed");
      yield* exec(cwd, "push", "-u", "origin", "pushed");
      yield* exec(cwd, "checkout", "main");
      yield* runAction({
        cwd,
        action: { kind: "deleteBranch", name: "pushed", force: false },
      }).pipe(Effect.flip);
      yield* runAction({
        cwd,
        action: { kind: "deleteRemoteBranch", ref: "refs/remotes/origin/other" },
      });
      const pruned = yield* overview({ cwd });
      assert.notInclude([...pruned.remoteBranches], "origin/other");
      assert.notInclude(
        pruned.branches.map((branch) => branch.name),
        "clash",
      );

      const head = () =>
        exec(cwd, "rev-parse", "HEAD").pipe(Effect.map((out) => out.stdout.trim()));
      const merge = (options: { noCommit?: boolean; rebase?: boolean }) =>
        runAction({ cwd, action: { kind: "merge", ref: "refs/heads/side", ...options } });
      yield* exec(cwd, "checkout", "-b", "side", "main");
      yield* commit("on-side");
      yield* exec(cwd, "checkout", "main");

      // Not committing leaves the work staged, even where a fast-forward was possible.
      const base = yield* head();
      yield* merge({ noCommit: true });
      assert.strictEqual(yield* head(), base);
      assert.strictEqual((yield* overview({ cwd })).changedFiles, 1);
      yield* exec(cwd, "merge", "--abort");

      yield* commit("on-main");
      yield* merge({ rebase: true });
      const merges = yield* exec(cwd, "rev-list", "--merges", "--count", `${base}..HEAD`);
      assert.strictEqual(merges.stdout.trim(), "0");
      assert.isTrue(yield* fs.exists(path.join(cwd, "on-side")));
    }).pipe(Effect.scoped),
  );
});

it.layer(layer)("GitWorkspace file actions", (it) => {
  it.effect("discards, deletes and stashes chosen files, and moves the branch", () =>
    Effect.gen(function* () {
      const git = yield* GitVcsDriver.GitVcsDriver;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const exec = (...args: string[]) =>
        git
          .execute({ operation: "GitWorkspace.test", cwd, args, timeoutMs: 10_000 })
          .pipe(Effect.map((result) => result.stdout.trim()));
      const write = (name: string, text: string) => fs.writeFileString(path.join(cwd, name), text);
      const read = (name: string) => fs.readFileString(path.join(cwd, name));
      const exists = (name: string) => fs.exists(path.join(cwd, name));
      const act = (action: Parameters<typeof runAction>[0]["action"]) => runAction({ cwd, action });
      yield* exec("init", "-b", "main");
      yield* exec("config", "user.email", "test@test.com");
      yield* exec("config", "user.name", "Test");
      yield* write("a.txt", "a\n");
      yield* write("b.txt", "b\n");
      yield* write("c [1].txt", "c\n");
      yield* exec("add", ".");
      yield* exec("commit", "-m", "base");
      const base = yield* exec("rev-parse", "HEAD");

      // A modified file, a staged new one, an untracked one and a deleted one, together.
      yield* write("a.txt", "changed\n");
      yield* write("new.txt", "new\n");
      yield* exec("add", "new.txt");
      yield* write("loose.txt", "loose\n");
      yield* fs.remove(path.join(cwd, "c [1].txt"));
      yield* act({ kind: "discard", paths: ["a.txt", "new.txt", "loose.txt", "c [1].txt"] });
      assert.strictEqual(yield* read("a.txt"), "a\n");
      assert.strictEqual(yield* read("c [1].txt"), "c\n");
      assert.isFalse(yield* exists("new.txt"));
      assert.isFalse(yield* exists("loose.txt"));
      assert.strictEqual(yield* exec("status", "--porcelain"), "");

      yield* write("loose.txt", "loose\n");
      yield* act({ kind: "deleteFiles", paths: ["b.txt", "loose.txt"] });
      assert.isFalse(yield* exists("b.txt"));
      assert.isFalse(yield* exists("loose.txt"));
      assert.strictEqual(yield* exec("status", "--porcelain"), "D b.txt");
      yield* act({ kind: "discard", paths: ["b.txt"] });

      // Stashes are found by commit, so a newer stash does not shift the one asked for.
      yield* write("a.txt", "first\n");
      yield* act({ kind: "stash", message: "first", paths: ["a.txt"] });
      yield* write("b.txt", "second\n");
      yield* write("untracked.txt", "u\n");
      yield* act({ kind: "stash", message: "" });
      assert.isFalse(yield* exists("untracked.txt"));
      const stashes = (yield* overview({ cwd })).stashes;
      assert.deepStrictEqual(
        stashes.map((stash) => stash.subject.replace(/^On main: /, "")),
        ["WIP on main: " + base.slice(0, 7) + " base", "first"],
      );
      yield* act({ kind: "applyStash", sha: stashes[1]!.sha, pop: true });
      assert.strictEqual(yield* read("a.txt"), "first\n");
      yield* act({ kind: "dropStash", sha: stashes[0]!.sha });
      assert.deepStrictEqual((yield* overview({ cwd })).stashes, []);
      const gone = yield* act({ kind: "dropStash", sha: stashes[0]!.sha }).pipe(Effect.flip);
      assert.strictEqual(gone._tag, "GitCommandError");

      yield* exec("commit", "-am", "second");
      yield* act({ kind: "undoCommit" });
      assert.strictEqual(yield* exec("rev-parse", "HEAD"), base);
      assert.strictEqual(yield* exec("status", "--porcelain"), "M  a.txt");
      yield* exec("commit", "-m", "again");
      yield* act({ kind: "reset", sha: base, mode: "hard" });
      assert.strictEqual(yield* read("a.txt"), "a\n");

      yield* act({ kind: "createBranch", name: "topic", sha: base });
      assert.strictEqual(yield* exec("branch", "--show-current"), "topic");
    }).pipe(Effect.scoped),
  );
});
