/* global describe, it */

const run = require("../../lib/routes/bins/run");

require("should");

const UUID = `mock_${"a".repeat(32)}`;

const mockWithText = (text) => ({
	status: 200,
	statusText: "OK",
	httpVersion: "HTTP/1.1",
	headers: [],
	cookies: [],
	content: { size: 0, mimeType: "application/json", text, compression: 0 },
	headersSize: -1,
	bodySize: -1,
	redirectURL: "",
});

// Runs the mock handler against a fake Redis client holding `mock` and
// resolves with the response it sent.
const request = (mock, { dynamicMockEnabled, query = {} }) =>
	new Promise((resolve, reject) => {
		const logged = [];
		const client = {
			get: (key, cb) =>
				cb(null, key === `bin:${UUID}/hello` ? JSON.stringify(mock) : null),
			rpush: (...args) => logged.push(args),
			ltrim: () => {},
		};
		const req = {
			method: "GET",
			params: { uuid: UUID, 0: "/hello" },
			query,
			headers: {},
			har: {
				log: {
					entries: [
						{
							startedDateTime: new Date().toISOString(),
							clientIPAddress: "127.0.0.1",
							request: {
								method: "GET",
								url: `http://localhost/bin/${UUID}/hello`,
								httpVersion: "HTTP/1.1",
								headersSize: 0,
								bodySize: 0,
							},
						},
					],
				},
			},
		};
		const res = {
			statusCode: 200,
			set() {},
			cookie() {},
			location() {},
			status(code) {
				this.statusCode = code;
				return this;
			},
			json(body) {
				resolve({ status: this.statusCode, body, logged });
			},
			send(body) {
				resolve({ status: this.statusCode, body, logged });
			},
		};

		run(client, { dynamicMockEnabled })(req, res, (err) =>
			reject(err || new Error("mock not found")),
		);
	});

describe("/bin/:uuid (run)", () => {
	describe("with dynamic mocks enabled", () => {
		it("renders templates in the response body", async () => {
			const { status, body } = await request(
				mockWithText('{"q":"{{ req.queryParams.q }}"}'),
				{ dynamicMockEnabled: true, query: { q: "1" } },
			);

			status.should.equal(200);
			body.should.equal('{"q":"1"}');
		});

		it("refuses unsupported tags", async () => {
			const { status, body } = await request(
				mockWithText("{% for i in (1..3) %}{{ i }}{% endfor %}"),
				{ dynamicMockEnabled: true },
			);

			status.should.equal(500);
			body.error.should.equal("Error rendering body template");
		});
	});

	describe("with dynamic mocks disabled", () => {
		it("returns the response body as-is", async () => {
			const text = '{"q":"{{ req.queryParams.q }}"}';
			const { status, body, logged } = await request(mockWithText(text), {
				dynamicMockEnabled: false,
				query: { q: "1" },
			});

			status.should.equal(200);
			body.should.equal(text);
			logged.length.should.equal(1);
		});

		it("returns unsupported tags as-is instead of failing", async () => {
			const text = "{% for i in (1..3) %}{{ i }}{% endfor %}";
			const { status, body } = await request(mockWithText(text), {
				dynamicMockEnabled: false,
			});

			status.should.equal(200);
			body.should.equal(text);
		});
	});
});
