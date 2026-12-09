import { createGitWorkspaceEnvironmentAtoms } from "@t3tools/client-runtime/state/git-workspace";

import { connectionAtomRuntime } from "../connection/runtime";

export const gitWorkspaceEnvironment = createGitWorkspaceEnvironmentAtoms(connectionAtomRuntime);
