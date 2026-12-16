/**
 * Prints this build's release identity as Gradle project properties, in the
 * `ORG_GRADLE_PROJECT_<name>=<value>` form Gradle reads from the environment.
 * Append the output to `$GITHUB_ENV` and every later step's Gradle run picks
 * it up:
 *
 *   bun apps/mobile/scripts/release-identity-cli.ts >> "$GITHUB_ENV"
 *
 * Reads GITHUB_REF, GITHUB_RUN_NUMBER and GITHUB_SHA (no GITHUB_REF: a local
 * build), the last `v*.*.*` tag reachable from HEAD, and the Server's Cargo
 * version. A bad release tag exits 1 with the problem on stderr.
 */
import { readFileSync } from "node:fs";
import { releaseIdentity } from "./release-identity";

const repoRoot = new URL("../../../", import.meta.url).pathname;

function git(...args: string[]): string | undefined {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: repoRoot,
    stderr: "ignore",
  });
  const out = result.stdout.toString().trim();
  return result.success && out ? out : undefined;
}

function cargoVersion(): string | undefined {
  const toml = readFileSync(`${repoRoot}apps/server/Cargo.toml`, "utf8");
  return /^version\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
}

const env = process.env;
const ci = Boolean(env.GITHUB_REF);

try {
  const identity = releaseIdentity(
    ci
      ? {
          ref: env.GITHUB_REF,
          runNumber: Number(env.GITHUB_RUN_NUMBER),
          lastTag: git(
            "describe",
            "--tags",
            "--abbrev=0",
            "--match",
            "v[0-9]*.[0-9]*.[0-9]*",
          ),
          cargoVersion: cargoVersion(),
          shortHash:
            env.GITHUB_SHA?.slice(0, 7) ??
            git("rev-parse", "--short=7", "HEAD"),
        }
      : {},
  );
  const properties = {
    amaterasuBuildKind: identity.kind,
    amaterasuApplicationId: identity.applicationId,
    amaterasuAppName: identity.appName,
    amaterasuVersionName: identity.versionName,
    amaterasuVersionCode: identity.versionCode,
  };
  for (const [name, value] of Object.entries(properties)) {
    console.log(`ORG_GRADLE_PROJECT_${name}=${value}`);
  }
} catch (error) {
  console.error(
    `Release identity: ${error instanceof Error ? error.message : error}`,
  );
  process.exit(1);
}
