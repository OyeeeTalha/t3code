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
import { branchDiff } from "./GitWorkspace.ts";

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
