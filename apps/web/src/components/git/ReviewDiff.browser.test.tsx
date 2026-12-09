import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { useState } from "react";

import { render } from "../../../test/render";
import type { PendingReviewComment } from "../pullRequest/pullRequestReviewStore";
import { ReviewDiff } from "./ReviewDiff";

const PATCH = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,2 @@
 keep
-old
+new
`;

function Harness() {
  const [drafts, setDrafts] = useState<ReadonlyArray<PendingReviewComment>>([]);
  return (
    <ReviewDiff
      path="a.ts"
      patch={PATCH}
      drafts={drafts}
      onAdd={(comment) => setDrafts((current) => [...current, comment])}
      onRemove={(id) => setDrafts((current) => current.filter((draft) => draft.id !== id))}
    />
  );
}

it("adds a comment to a line, shows it as pending, and removes it", async () => {
  await using _screen = await render(<Harness />);
  await page.getByRole("button", { name: "Comment on this line" }).nth(2).click({ force: true });
  await page.getByRole("textbox").fill("Why change this?");
  await page.getByText("Add to review").click();
  await expect.element(page.getByText("Why change this?")).toBeVisible();
  await expect.element(page.getByText("Pending")).toBeVisible();
  await page.getByText("Remove").click();
  await expect.element(page.getByText("Why change this?")).not.toBeInTheDocument();
});
