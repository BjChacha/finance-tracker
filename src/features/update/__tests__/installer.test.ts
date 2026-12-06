/**
 * findCachedApk 与 downloadApk 取消/残留清理的单测：
 * 中断的下载会留下半截文件，只按“文件存在”判断会让用户装到坏包；
 * 取消下载时也必须主动清理缓存目录中的半截文件。
 */
jest.mock("expo-file-system", () => {
	const files: Record<string, { exists: boolean; size: number }> = {};
	let downloadImpl: (
		url: string,
		dest: MockFile,
		options?: { signal?: AbortSignal },
	) => Promise<MockFile | null> = async (_url, dest) => dest;

	class MockFile {
		private readonly key: string;
		uri: string;

		constructor(_dir: string, name: string) {
			this.key = name;
			this.uri = `file:///cache/${name}`;
		}

		get exists(): boolean {
			return files[this.key]?.exists ?? false;
		}

		get size(): number {
			return files[this.key]?.size ?? 0;
		}

		delete(): void {
			files[this.key] = { exists: false, size: 0 };
		}

		static createDownloadTask(
			url: string,
			dest: MockFile,
			options?: { signal?: AbortSignal },
		) {
			return {
				downloadAsync: () => downloadImpl(url, dest, options),
			};
		}
	}

	return {
		Paths: { cache: "/cache" },
		File: MockFile,
		__setFile: (name: string, exists: boolean, size: number) => {
			files[name] = { exists, size };
		},
		__setDownloadImpl: (
			impl: (
				url: string,
				dest: MockFile,
				options?: { signal?: AbortSignal },
			) => Promise<MockFile | null>,
		) => {
			downloadImpl = impl;
		},
	};
});

jest.mock("expo-file-system/legacy", () => ({ getContentUriAsync: jest.fn() }));
jest.mock("expo-intent-launcher", () => ({ startActivityAsync: jest.fn() }));

import { Platform } from "react-native";

import {
	DownloadCanceledError,
	downloadApk,
	findCachedApk,
} from "../installer";

type MockFs = {
	__setFile: (name: string, exists: boolean, size: number) => void;
	__setDownloadImpl: (
		impl: (
			url: string,
			dest: { uri: string },
			options?: { signal?: AbortSignal },
		) => Promise<unknown>,
	) => void;
};
const fs = jest.requireMock("expo-file-system") as MockFs;

beforeAll(() => {
	Object.defineProperty(Platform, "OS", { configurable: true, value: "android" });
});

describe("findCachedApk", () => {
	it("返回 URI when the cached size matches the release size", () => {
		fs.__setFile("finance-tracker-0.0.5.apk", true, 58077007);
		expect(findCachedApk({ version: "0.0.5", apkSize: 58077007 })).toBe(
			"file:///cache/finance-tracker-0.0.5.apk",
		);
	});

	it("拒绝截断的下载", () => {
		fs.__setFile("finance-tracker-0.0.6.apk", true, 1024);
		expect(findCachedApk({ version: "0.0.6", apkSize: 58077007 })).toBeNull();
	});

	it("没有缓存文件时返回 null", () => {
		expect(findCachedApk({ version: "0.0.7", apkSize: 58077007 })).toBeNull();
	});

	it("release 未给 size 时只要求文件非空", () => {
		fs.__setFile("finance-tracker-0.0.8.apk", true, 4096);
		expect(findCachedApk({ version: "0.0.8", apkSize: 0 })).toBe(
			"file:///cache/finance-tracker-0.0.8.apk",
		);
		fs.__setFile("finance-tracker-0.0.9.apk", true, 0);
		expect(findCachedApk({ version: "0.0.9", apkSize: 0 })).toBeNull();
	});
});

describe("downloadApk cancellation", () => {
	it("throws DownloadCanceledError immediately when signal is already aborted", async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(
			downloadApk(
				{ apkUrl: "https://example.com/app.apk", version: "0.1.0" },
				jest.fn(),
				{ signal: controller.signal },
			),
		).rejects.toBeInstanceOf(DownloadCanceledError);
	});

	it("deletes partial APK file and rejects with DownloadCanceledError when aborted mid-download", async () => {
		const controller = new AbortController();
		fs.__setDownloadImpl(async (_url, dest, options) => {
			fs.__setFile("finance-tracker-0.1.1.apk", true, 2048);
			controller.abort();
			if (options?.signal?.aborted) {
				const err = new Error("Aborted");
				err.name = "AbortError";
				throw err;
			}
			return dest;
		});

		await expect(
			downloadApk(
				{ apkUrl: "https://example.com/app.apk", version: "0.1.1" },
				jest.fn(),
				{ signal: controller.signal },
			),
		).rejects.toBeInstanceOf(DownloadCanceledError);

		expect(findCachedApk({ version: "0.1.1", apkSize: 0 })).toBeNull();
	});
});
