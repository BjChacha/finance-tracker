import path from "node:path";
import { createRepoView } from "../../scripts/agent-guidance/repo-view.mjs";
import { checkBuildReleaseGuards } from "../../scripts/agent-guidance/checks-domain.mjs";

const root = path.resolve(process.cwd());

function mutateJson(view, file, mutate) {
  const parsed = JSON.parse(view.read(file));
  mutate(parsed);
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

function guardViolations(overrides) {
  return checkBuildReleaseGuards(createRepoView(root, overrides));
}

describe("checkBuildReleaseGuards", () => {
  it("passes on the baseline repository", () => {
    expect(guardViolations({})).toEqual([]);
  });

  it("rejects a lifecycle script that auto-triggers release", () => {
    const packageJson = mutateJson(createRepoView(root), "package.json", (pkg) => {
      pkg.scripts.prepublish = "npm run release";
    });
    expect(
      guardViolations({ "package.json": packageJson }).some((item) =>
        item.message.includes("自动触发 release"),
      ),
    ).toBe(true);
  });

  it("rejects removal of the built-bundle API key assertion", () => {
    const buildScript = createRepoView(root)
      .read("scripts/build-apk.mjs")
      .replace("bundle.includes(key.trim())", "true");
    expect(
      guardViolations({ "scripts/build-apk.mjs": buildScript }).some((item) =>
        item.message.includes("bundle.includes(key.trim())"),
      ),
    ).toBe(true);
  });

  it("rejects version drift between app.json and package.json", () => {
    const packageJson = mutateJson(createRepoView(root), "package.json", (pkg) => {
      pkg.version = "9.9.9";
    });
    expect(
      guardViolations({ "package.json": packageJson }).some((item) =>
        item.message.includes("版本号不一致"),
      ),
    ).toBe(true);
  });

  it("requires the release script to refuse a dirty worktree", () => {
    const releaseScript = createRepoView(root)
      .read("scripts/release.mjs")
      .replaceAll("--porcelain", "--short");
    expect(
      guardViolations({ "scripts/release.mjs": releaseScript }).some((item) =>
        item.message.includes("脏工作区"),
      ),
    ).toBe(true);
  });
});
