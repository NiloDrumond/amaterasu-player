/**
 * The release identity: everything that differs between Android builds,
 * worked out from where the build runs. Pure, so it is tested without CI or
 * Gradle; `release-identity-cli.ts` gathers the inputs and hands the result
 * to Gradle as properties.
 */

export type BuildKind = 'release' | 'nightly' | 'pull-request' | 'local';

export interface ReleaseInputs {
	/** The git ref being built (`GITHUB_REF`), or undefined outside CI. */
	ref?: string;
	/** The workflow run number (`GITHUB_RUN_NUMBER`). */
	runNumber?: number;
	/** The last `v*.*.*` tag reachable from the commit, if any. */
	lastTag?: string;
	/** The Server's Cargo version, the base before the first tag. */
	cargoVersion?: string;
	/** The commit's short hash. */
	shortHash?: string;
}

export type GradleVariant = 'debug' | 'release';

export interface ReleaseIdentity {
	kind: BuildKind;
	applicationId: string;
	appName: string;
	/** The Gradle build type to assemble: signed `release` or `debug`. */
	variant: GradleVariant;
	versionName: string;
	versionCode: number;
}

const RELEASE_ID = 'dev.amaterasu.player';

/** What each kind installs as, and which Gradle variant builds it. */
const APPS: Record<BuildKind, Pick<ReleaseIdentity, 'applicationId' | 'appName' | 'variant'>> = {
	release: { applicationId: RELEASE_ID, appName: 'Amaterasu', variant: 'release' },
	nightly: {
		applicationId: `${RELEASE_ID}.nightly`,
		appName: 'Amaterasu Nightly',
		variant: 'release',
	},
	'pull-request': { applicationId: RELEASE_ID, appName: 'Amaterasu', variant: 'debug' },
	local: { applicationId: RELEASE_ID, appName: 'Amaterasu', variant: 'debug' },
};

type Version = Pick<ReleaseIdentity, 'versionName' | 'versionCode'>;

/** Plain `X.Y.Z`: no pre-release or build suffix, no leading zeros. */
const PLAIN_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * A release tag's version code, `major*1_000_000 + minor*1_000 + patch`. A
 * minor or patch of 1000 would collide with the next minor or major, so it is
 * refused, as is anything but a plain `X.Y.Z`.
 */
function releaseVersion(tag: string): Version {
	const versionName = tag.slice(1);
	const match = PLAIN_VERSION.exec(versionName);
	if (!tag.startsWith('v') || !match) {
		throw new Error(
			`Release tag ${tag} is not a plain vX.Y.Z (no pre-release or build suffix, no leading zeros).`,
		);
	}
	const [major, minor, patch] = match.slice(1).map(Number);
	for (const [part, value] of [
		['minor', minor],
		['patch', patch],
	] as const) {
		if (value >= 1000) {
			throw new Error(
				`Release tag ${tag} has a ${part} of ${value}; it must be below 1000, or version codes collide.`,
			);
		}
	}
	return { versionName, versionCode: major * 1_000_000 + minor * 1_000 + patch };
}

/** The version a local build keeps: P6b's fixed development version. */
const LOCAL_VERSION: Version = { versionName: '1.0', versionCode: 1 };

/**
 * Release (`refs/tags/v*`), nightly (`refs/heads/main`), pull request (any
 * other ref: `refs/pull/*`, or a manual run on another branch, built as a
 * never-published debug APK) or local (no ref).
 */
export function releaseIdentity(inputs: ReleaseInputs): ReleaseIdentity {
	const { ref } = inputs;
	const [kind, version]: [BuildKind, Version] = !ref
		? ['local', LOCAL_VERSION]
		: ref.startsWith('refs/tags/')
			? ['release', releaseVersion(ref.slice('refs/tags/'.length))]
			: [ref === 'refs/heads/main' ? 'nightly' : 'pull-request', nightlyVersion(inputs)];
	return { kind, ...APPS[kind], ...version };
}

/**
 * `<base>-nightly.<run>+g<hash>`, coded by the run number. The base is the
 * last release tag, or the Cargo version before the first tag, as the Docker
 * workflow does for the Server.
 */
function nightlyVersion({ runNumber, lastTag, cargoVersion, shortHash }: ReleaseInputs): Version {
	if (!runNumber || !Number.isInteger(runNumber) || runNumber < 1) {
		throw new Error(`A CI build needs a positive workflow run number, got ${runNumber}.`);
	}
	if (!shortHash) throw new Error('A CI build needs the commit hash.');
	const base = lastTag ? lastTag.replace(/^v/, '') : cargoVersion;
	if (!base) throw new Error('A CI build needs a release tag or the Server Cargo version.');
	return {
		versionName: `${base}-nightly.${runNumber}+g${shortHash}`,
		versionCode: runNumber,
	};
}
