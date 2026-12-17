import { describe, expect, it } from 'bun:test';
import { releaseIdentity, type ReleaseInputs } from './release-identity';

const CI = {
	runNumber: 42,
	lastTag: 'v0.2.0',
	cargoVersion: '0.2.0',
	shortHash: 'abc1234',
};
const tag = (name: string): ReleaseInputs => ({
	...CI,
	ref: `refs/tags/${name}`,
});

describe('a release tag', () => {
	it('gives the release app, named by the tag', () => {
		expect(releaseIdentity(tag('v1.2.3'))).toEqual({
			kind: 'release',
			applicationId: 'dev.amaterasu.player',
			appName: 'Amaterasu',
			variant: 'release',
			versionName: '1.2.3',
			versionCode: 1002003,
		});
	});

	it.each([
		['v0.2.0', 2000],
		['v10.0.0', 10000000],
		['v1.999.999', 1999999],
	])('%s has version code %d', (name, code) => {
		expect(releaseIdentity(tag(name)).versionCode).toBe(code);
	});

	it('always gives a later tag a larger code, across minor and major bumps', () => {
		const order = ['v0.2.0', 'v0.2.1', 'v0.2.999', 'v0.3.0', 'v0.999.999', 'v1.0.0', 'v2.0.0'];
		const codes = order.map((name) => releaseIdentity(tag(name)).versionCode);
		expect(codes).toEqual([...codes].sort((a, b) => a - b));
		expect(new Set(codes).size).toBe(codes.length);
	});

	it.each([
		['v1.2.3-rc1', /v1\.2\.3-rc1.*X\.Y\.Z/],
		['v1.2.3+build5', /X\.Y\.Z/],
		['v1.2', /v1\.2\b.*X\.Y\.Z/],
		['v01.2.3', /X\.Y\.Z/],
		['v1.1000.0', /minor.*1000/],
		['v1.2.1000', /patch.*1000/],
	])('refuses %s, naming the problem', (name, message) => {
		expect(() => releaseIdentity(tag(name))).toThrow(message);
	});
});

describe('a push to main', () => {
	const main: ReleaseInputs = {
		...CI,
		ref: 'refs/heads/main',
		lastTag: 'v0.3.1',
		runNumber: 57,
	};

	it('gives the nightly app, coded by run, named by last tag, run and commit', () => {
		expect(releaseIdentity(main)).toEqual({
			kind: 'nightly',
			applicationId: 'dev.amaterasu.player.nightly',
			appName: 'Amaterasu Nightly',
			variant: 'release',
			versionName: '0.3.1-nightly.57+gabc1234',
			versionCode: 57,
		});
	});

	it('builds on the Cargo version before the first tag', () => {
		const first = releaseIdentity({
			...main,
			lastTag: undefined,
			cargoVersion: '0.2.0',
		});
		expect(first.versionName).toBe('0.2.0-nightly.57+gabc1234');
	});
});

describe('a pull request', () => {
	it('gives a debug build of the release app, versioned like a nightly', () => {
		expect(releaseIdentity({ ...CI, ref: 'refs/pull/12/merge', runNumber: 88 })).toEqual({
			kind: 'pull-request',
			applicationId: 'dev.amaterasu.player',
			appName: 'Amaterasu',
			variant: 'debug',
			versionName: '0.2.0-nightly.88+gabc1234',
			versionCode: 88,
		});
	});
});

describe('the Gradle variant', () => {
	it.each([
		['a release tag', 'release', tag('v1.2.3')],
		['a push to main', 'release', { ...CI, ref: 'refs/heads/main' }],
		['a pull request', 'debug', { ...CI, ref: 'refs/pull/12/merge' }],
		['a manual run off main', 'debug', { ...CI, ref: 'refs/heads/feature' }],
		['a local build', 'debug', {}],
	] as const)('%s builds %s', (_, variant, inputs: ReleaseInputs) => {
		expect(releaseIdentity(inputs).variant).toBe(variant);
	});
});

describe('a local build', () => {
	it('keeps the fixed development version with no CI inputs', () => {
		expect(releaseIdentity({})).toEqual({
			kind: 'local',
			applicationId: 'dev.amaterasu.player',
			appName: 'Amaterasu',
			variant: 'debug',
			versionName: '1.0',
			versionCode: 1,
		});
	});
});
