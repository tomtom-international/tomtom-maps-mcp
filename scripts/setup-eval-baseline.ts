/*
 * Copyright (C) 2025 TomTom Navigation B.V.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Prepares the checkout the evals compare against.
 *
 * Creates a git worktree parked on `main` as it is now on the remote,
 * installs its dependencies and builds it, so `EVAL_SERVER_ROOT` has a real
 * `bin/tomtom-mcp.js` to spawn. A worktree rather than a branch switch because
 * both servers have to exist at once: the comparison runs this tree's harness
 * against that tree's server.
 *
 *   pnpm evals:baseline:setup                  # origin/main, fetched first
 *   EVAL_BASELINE_REF=<sha> pnpm evals:baseline:setup
 *
 * Idempotent: an existing worktree at the target path is moved to the ref and rebuilt.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));

const git = (args: string[], cwd = ROOT_DIR): string =>
  execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();

/** Fetches `main`, so the baseline is today's and not the one this clone last saw. */
function fetchedMain(): string {
  try {
    git(["fetch", "origin", "main"]);
  } catch {
    console.warn("could not fetch origin/main: using the one this clone last saw\n");
  }
  return "origin/main";
}

/**
 * The commit the comparison is against: `main` as it is now, so a branch is always measured
 * against what it would merge into. A branch behind `main` also differs from it by what landed
 * there since, so merge `main` in first to read the difference as the branch's own.
 * `EVAL_BASELINE_REF` names another commit.
 */
const REF = process.env.EVAL_BASELINE_REF?.trim() || fetchedMain();
const WORKTREE = path.resolve(
  ROOT_DIR,
  process.env.EVAL_BASELINE_DIR?.trim() || "../tomtom-mcp-baseline"
);

const run = (command: string, args: string[], cwd: string): void => {
  console.log(`  $ ${command} ${args.join(" ")}`);
  execFileSync(command, args, { cwd, stdio: "inherit" });
};

const resolved = git(["rev-parse", "--short", REF]);

console.log(`baseline ref  ${REF} → ${resolved}`);
console.log(`worktree      ${WORKTREE}\n`);

if (fs.existsSync(WORKTREE)) {
  // A directory inside another checkout would detach and rebuild that one, and a checkout
  // keeps local edits to files both commits share, so build neither.
  if (
    fs.realpathSync(git(["rev-parse", "--show-toplevel"], WORKTREE)) !== fs.realpathSync(WORKTREE)
  ) {
    throw new Error(
      `${WORKTREE} exists but is not a checkout of its own: remove it or name another.`
    );
  }
  if (git(["status", "--porcelain", "--untracked-files=no"], WORKTREE)) {
    throw new Error(`${WORKTREE} has uncommitted changes: commit, stash or discard them first.`);
  }
  console.log("worktree exists — reusing it\n");
  run("git", ["checkout", "--detach", resolved], WORKTREE);
} else {
  run("git", ["worktree", "add", "--detach", WORKTREE, resolved], ROOT_DIR);
}

// The old tree's lockfile pins its own dependency set; installing in place is
// what makes its `dist/` a faithful build of that commit rather than of this
// one's node_modules.
run("pnpm", ["install", "--frozen-lockfile"], WORKTREE);
run("pnpm", ["build"], WORKTREE);

console.log(
  [
    "",
    "baseline ready. Run both checkouts and compare them:",
    "",
    `  pnpm evals:run --target baseline=${path.relative(ROOT_DIR, WORKTREE)} --target current=.`,
    "",
    "Remove it with:",
    `  git worktree remove ${WORKTREE}`,
    "",
  ].join("\n")
);
