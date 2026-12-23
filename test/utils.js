/* global describe, it */

const pkg = require("../package.json");
const utils = require("../lib/utils");

require("should");

const fixture = {
	method: "POST",
	url: "http://mockbin.com/",
	protocol: "http",
	versionMajor: "1",
	versionMinor: "1",
	ip: "127.0.0.1",
	body: "",
	rawBody: "",
	hostname: "mockbin.com",
	originalUrl: "/",
	forwarded: {
		proto: "http",
	},
	headers: {
		foo: "bar",
	},
};

describe("Utils", () => {
	describe("ObjectToArray", () => {
		it("should return blank array on undefined", (done) => {
			const result = utils.objectToArray(undefined);

			result.should.be.an.Array();
			result.length.should.be.equal(0);

			done();
		});

		it("should return blank array on invalid type", (done) => {
			const result = utils.objectToArray("foo");

			result.should.be.an.Array();
			result.length.should.be.equal(0);

			done();
		});

		it("should convert to name/value pair", (done) => {
			const result = utils.objectToArray(fixture.headers);

			result.should.be.an.Array();
			result.should.be.eql([
				{
					name: "foo",
					value: "bar",
				},
			]);

			done();
		});
	});

	describe("isDynamicMockEnabled", () => {
		const { isDynamicMockEnabled } = utils;

		it("is on for self-hosted mocks by default", () => {
			isDynamicMockEnabled({}).should.be.true();
			isDynamicMockEnabled({ MOCKBIN_IS_CLOUD_MOCK: "false" }).should.be.true();
		});

		it("is off for cloud mocks by default", () => {
			isDynamicMockEnabled({ MOCKBIN_IS_CLOUD_MOCK: "true" }).should.be.false();
			isDynamicMockEnabled({
				MOCKBIN_IS_CLOUD_MOCK: "true",
				MOCKBIN_DYNAMIC_MOCK_ENABLED: "",
			}).should.be.false();
		});

		it("can be turned on for cloud mocks", () => {
			isDynamicMockEnabled({
				MOCKBIN_IS_CLOUD_MOCK: "true",
				MOCKBIN_DYNAMIC_MOCK_ENABLED: "true",
			}).should.be.true();
			isDynamicMockEnabled({
				MOCKBIN_IS_CLOUD_MOCK: "true",
				MOCKBIN_DYNAMIC_MOCK_ENABLED: " TRUE ",
			}).should.be.true();
		});

		it("can be turned off for self-hosted mocks", () => {
			isDynamicMockEnabled({
				MOCKBIN_DYNAMIC_MOCK_ENABLED: "false",
			}).should.be.false();
		});

		it("ignores an invalid value and uses the default", () => {
			const warn = console.warn;
			const warnings = [];
			console.warn = (message) => warnings.push(message);
			try {
				isDynamicMockEnabled({
					MOCKBIN_IS_CLOUD_MOCK: "true",
					MOCKBIN_DYNAMIC_MOCK_ENABLED: "yes",
				}).should.be.false();
				isDynamicMockEnabled({
					MOCKBIN_DYNAMIC_MOCK_ENABLED: "1",
				}).should.be.true();
			} finally {
				console.warn = warn;
			}
			warnings.length.should.equal(2);
		});
	});

	describe("getReqHeaderSize", () => {
		it("should calculate header size", (done) => {
			const result = utils.getReqHeaderSize(fixture);

			result.should.be.a.Number();
			result.should.be.equal(47);

			done();
		});
	});

	describe("isValidCompoundId", () => {
		const validId = `mock_${"a".repeat(32)}`;

		it("should return null for a valid id and basic path", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo/bar_baz-qux~.txt");

			should(result).be.exactly(null);

			done();
		});

		it("should return null for a path with sub-delim characters", (done) => {
			const result = utils.isValidCompoundId(
				validId,
				"/foo;bar=baz,qux!$&'()*+",
			);

			should(result).be.exactly(null);

			done();
		});

		it("should return null for a path with `:` and `@`", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo:8080/@user");

			should(result).be.exactly(null);

			done();
		});

		it("should return null for a path containing `..`", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo/../bar");

			should(result).be.exactly(null);

			done();
		});

		it("should return an error for a path containing `%`", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo%2Fbar");

			result.should.be.an.Object();
			result.error.should.be.equal("Invalid Path Characters");

			done();
		});

		it("should return an error for a path containing a space", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo bar");

			result.should.be.an.Object();
			result.error.should.be.equal("Invalid Path Characters");

			done();
		});

		it("should return an error for a path containing `?`", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo?bar=1");

			result.should.be.an.Object();
			result.error.should.be.equal("Invalid Path Characters");

			done();
		});

		// Blocks markup-breaking chars, since the path is rendered raw into bin/view.pug.
		['"', "<", ">"].forEach((char) => {
			it(`should return an error for a path containing \`${char}\``, (done) => {
				const result = utils.isValidCompoundId(validId, `/foo${char}bar`);

				result.should.be.an.Object();
				result.error.should.be.equal("Invalid Path Characters");

				done();
			});
		});

		// Blocks CRLF, since the path flows into the `Location` header and stored HAR logs.
		["\r", "\n", "\r\n"].forEach((seq) => {
			it(`should return an error for a path containing ${JSON.stringify(seq)}`, (done) => {
				const result = utils.isValidCompoundId(validId, `/foo${seq}bar`);

				result.should.be.an.Object();
				result.error.should.be.equal("Invalid Path Characters");

				done();
			});
		});

		it("should return an error for a path containing a backslash", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo\\bar");

			result.should.be.an.Object();
			result.error.should.be.equal("Invalid Path Characters");

			done();
		});

		it("should return an error for a path containing a null byte", (done) => {
			const result = utils.isValidCompoundId(validId, "/foo\0bar");

			result.should.be.an.Object();
			result.error.should.be.equal("Invalid Path Characters");

			done();
		});

		it("should return an error for a malformed id", (done) => {
			const result = utils.isValidCompoundId("not_a_valid_id", "/foo");

			result.should.be.an.Object();
			result.error.should.be.equal('Invalid Mock "id"');

			done();
		});

		it("should return null for a path of exactly 1900 characters", (done) => {
			const result = utils.isValidCompoundId(validId, `/${"a".repeat(1899)}`);

			should(result).be.exactly(null);

			done();
		});

		it("should return an error for a path of exactly 1901 characters", (done) => {
			const result = utils.isValidCompoundId(validId, `/${"a".repeat(1900)}`);

			result.should.be.an.Object();
			result.error.should.be.equal('Invalid Mock "path" length');

			done();
		});
	});

	describe("createHar", () => {
		const result = utils.createHar(fixture);

		result.log.entries[0].startedDateTime = "now";

		result.should.be.an.Object();
		result.should.eql({
			log: {
				version: "1.2",
				creator: {
					name: "mockbin.com",
					version: pkg.version,
				},

				entries: [
					{
						startedDateTime: "now",
						clientIPAddress: "127.0.0.1",
						request: {
							method: "POST",
							url: "http://mockbin.com/",
							httpVersion: "HTTP/1.1",
							cookies: [],
							headers: [
								{
									name: "foo",
									value: "bar",
								},
							],
							queryString: [],
							postData: {
								mimeType: "application/octet-stream",
								params: [],
								text: "",
							},
							headersSize: 47,
							bodySize: 0,
						},
					},
				],
			},
		});
	});

	describe("createSimpleHar", () => {});
});
