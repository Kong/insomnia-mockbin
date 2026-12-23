const pkg = require("../package.json");

const utils = {
	// Longest mock response body, in characters, that can be saved. LiquidJS
	// refuses to parse a template longer than this (parseLimit in
	// routes/bins/run.js), so a longer body could be stored but never served.
	MAX_MOCK_BODY_LENGTH: 1e6,

	// Whether mock response bodies are rendered as LiquidJS templates (dynamic
	// mocks). MOCKBIN_DYNAMIC_MOCK_ENABLED ("true" / "false") decides; when it
	// is unset or empty, dynamic mocks are off for the cloud mock service and
	// on for self-hosted mocks. Any other value is treated as unset (fail
	// closed for the cloud). Call once at startup, not per request.
	isDynamicMockEnabled: (env = process.env) => {
		const defaultValue = env.MOCKBIN_IS_CLOUD_MOCK !== "true";
		const raw = (env.MOCKBIN_DYNAMIC_MOCK_ENABLED || "").trim().toLowerCase();

		if (raw === "true") {
			return true;
		}
		if (raw === "false") {
			return false;
		}
		if (raw !== "") {
			console.warn(
				`Invalid MOCKBIN_DYNAMIC_MOCK_ENABLED value "${env.MOCKBIN_DYNAMIC_MOCK_ENABLED}", expected "true" or "false". Using the default: ${defaultValue}`,
			);
		}
		return defaultValue;
	},

	// HTTP method + ID + route name: POST1234/foo OR 1234/foo
	// method is gathered from the insomnia-mock-method header
	// id is first slug of the url and path is the rest of the url
	// NOTE: http method GET is ingored in the compound id in order to preserve existing mocks
	// compoundId is used to store and retrieve mocks from redis
	createCompoundId: (method, id, path) => {
		return method?.toUpperCase() === "GET"
			? id + path
			: (method?.toUpperCase() || "") + id + path;
	},
	objectToArray: (obj) => {
		if (!obj || typeof obj !== "object") {
			return [];
		}

		const results = Object.keys(obj).reduce((results, name) => {
			results.push({
				name: name,
				value: obj[name],
			});

			return results;
		}, []);

		return results;
	},

	isValidCompoundId(id, path) {
		let status = null;
		if (!/^mock_[a-f0-9]{32}$/.test(id)) {
			status = {
				error: 'Invalid Mock "id"',
				message: 'The Mock "id" does not match the expected format.',
			};
		}

		// Ensure the `path` length is not over 1900 characters (This will limit the entire path to 2000~).
		if (!status && path.length > 1900) {
			status = {
				error: 'Invalid Mock "path" length',
				message: "The provided path exceeds the maximum character limit.",
			};
		}
		// Allow RFC 3986 path chars (unreserved + sub-delims + `:` + `@`) but not `%`.
		// Express has already URL-decoded req.params by this point, so any `%` that
		// reaches here is a stray literal, not the start of a `%XX` escape — reject it.
		if (!status && /[^a-zA-Z0-9\-._~!$&'()*+,;=:@\/]/.test(path)) {
			status = {
				error: "Invalid Path Characters",
				message: "The path contains illegal characters.",
			};
		}
		return status;
	},

	getReqHeaderSize: (req) => {
		const keys = Object.keys(req.headers);

		const values = keys.map((key) => req.headers[key]);

		const headers =
			req.method +
			req.url +
			req.versionMajor +
			req.versionMinor +
			keys.join() +
			values.join();

		// startline: [method] [url] HTTP/1.1\r\n = 12
		// endline: \r\n = 2
		// every header + \r\n = * 2
		return Buffer.from(headers).length + keys.length * 2 + 12 + 2;
	},

	createHar: (req) => ({
		log: {
			version: "1.2",
			creator: {
				name: "mockbin.com",
				version: pkg.version,
			},
			entries: [
				{
					startedDateTime: new Date().toISOString(),
					clientIPAddress: req.ip,
					request: {
						method: req.method,
						url: `${req.protocol}://${req.hostname}${req.originalUrl}`,
						httpVersion: "HTTP/1.1",
						// TODO, add cookie details
						cookies: utils.objectToArray(req.cookies),
						headers: utils.objectToArray(req.headers),
						queryString: utils.objectToArray(req.query),
						// TODO
						postData: {
							mimeType: req.contentType
								? req.contentType
								: "application/octet-stream",
							text: req.body,
							params: [],
						},
						headersSize: utils.getReqHeaderSize(req),
						bodySize: req.rawBody.length,
					},
				},
			],
		},
	}),

	createSimpleHar: (req) => ({
		startedDateTime: new Date().toISOString(),
		clientIPAddress: req.ip,
		method: req.method,
		url: `${req.protocol}://${req.hostname}${req.originalUrl}`,
		httpVersion: "HTTP/1.1",
		// TODO, add cookie details
		cookies: req.cookies,
		headers: req.headers,
		queryString: req.query,
		// TODO
		postData: {
			mimeType: req.contentType ? req.contentType : "application/octet-stream",
			text: req.body,
			params: [],
		},
		headersSize: utils.getReqHeaderSize(req),
		bodySize: req.rawBody.length,
	}),
};

module.exports = utils;
