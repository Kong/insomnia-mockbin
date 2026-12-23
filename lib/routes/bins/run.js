const debug = require("debug")("mockbin");
const {
	createCompoundId,
	isDynamicMockEnabled,
	MAX_MOCK_BODY_LENGTH,
} = require("../../utils");
const { Liquid, Drop } = require("liquidjs");

// @faker-js/faker v10 is ESM-only, but this file is CommonJS.
let faker;
const fakerReady = import("@faker-js/faker").then((mod) => {
	faker = mod.faker;
});

// `dynamicMockEnabled` is a boolean resolved once at startup (see server.js).
// Callers that don't pass it get the env default. Only `true` turns rendering
// on: any other value, such as the string "false", leaves it off.
module.exports =
	(client, { dynamicMockEnabled = isDynamicMockEnabled() } = {}) =>
	async (req, res, next) => {
		await fakerReady;

		const compoundId = createCompoundId(
			req.method,
			req.params.uuid,
			req.params[0],
		);

		const legacyCompoundId = req.params.uuid + req.params[0];

		// TODO: refactor with async/await after upgrading to Express 5
		client.get(`bin:${compoundId}`, function (err, value) {
			try {
				if (err) {
					debug(err);
					throw err;
				}
				if (value) {
					return onGetMockRoute({
						value,
						client,
						compoundId,
						req,
						res,
						dynamicMockEnabled,
					});
				}

				// Value is null, try the legacy compound id for backward compatibility
				if (legacyCompoundId !== compoundId) {
					console.log(
						`Cannot find bin with compoundId ${compoundId}, trying legacy compoundId ${legacyCompoundId}`,
					);
					client.get(`bin:${legacyCompoundId}`, function (err, value) {
						try {
							if (err) {
								debug(err);
								throw err;
							}
							if (value) {
								return onGetMockRoute({
									value,
									client,
									// Use the new compoundId for logging the request, so that the logs are consistent and not fragmented between the new and legacy compound ids.
									compoundId,
									req,
									res,
									dynamicMockEnabled,
								});
							}

							next();
						} catch (e) {
							next(e);
						}
					});
					return;
				}
				next();
			} catch (e) {
				next(e);
			}
		});
	};

function onGetMockRoute({
	value,
	client,
	compoundId,
	req,
	res,
	dynamicMockEnabled,
}) {
	const har = JSON.parse(value);

	// log interaction & send the appropriate response based on HAR
	client.rpush(
		`log:${compoundId}`,
		JSON.stringify(removeSensitiveData(req.har.log.entries[0])),
	);
	client.ltrim(`log:${compoundId}`, 0, 100);

	// headers
	har.headers.map((header) => {
		res.set(header.name.trim(), header.value);
	});

	// cookies
	har.cookies.map((cookie) => {
		res.cookie(cookie.name, cookie.value);
	});

	// status
	res.httpVersion = har.httpVersion.split("/")[1];
	res.statusCode = har.status || 200;
	res.statusMessage = har.statusText
		? encodeURIComponent(har.statusText)
		: "OK";

	// special condition
	if (har.redirectURL !== "") {
		res.location(har.redirectURL);
	}

	let body = har.content.text || null;
	// With dynamic mocks disabled, the body is sent as-is, templates included.
	if (body && dynamicMockEnabled === true) {
		try {
			body = renderBody({
				template: body,
				req,
			});
		} catch (e) {
			debug(`Error rendering body template for ${compoundId}: ${e.message}`);
			return res.status(500).json({
				error: "Error rendering body template",
				message: e.message,
			});
		}
	}

	return res.send(body);
}

let engine = null;

(function initEngine() {
	engine = new Liquid({
		parseLimit: MAX_MOCK_BODY_LENGTH, // 1M, typical size ((character length)) of your templates in each render
		renderLimit: 500, // 500ms, limit the time consumed by each render
		memoryLimit: 1e7, // 10M, memory available for LiquidJS (1e9 for 1GB)
		ownPropertyOnly: true, // Disallow access to prototype properties to prevent prototype pollution attacks
		strictVariables: false, // Undefined variables will be rendered as empty string
		strictFilters: true, // Throw an error when using undefined filters to avoid unintended behavior
		lenientIf: true, // Treat undefined or non-boolean values as falsy in if/unless conditions, avoids render errors
		cache: false, // Disable template caching
	});

	const builtInFilterWhiteList = ["default"];

	function disabledFilter(name) {
		return function () {
			throw new Error(`filter "${name}" unsupported`);
		};
	}

	for (const filterName in engine.filters) {
		if (!builtInFilterWhiteList.includes(filterName)) {
			engine.registerFilter(filterName, disabledFilter(filterName));
		}
	}

	const builtInTagWhiteList = [
		"assign",
		/* "break",
		"continue",
		"for", */
		"if",
		"raw",
		"unless",
	];

	const disabledTag = {
		parse: function (token) {
			throw new Error(`tag "${token.name}" unsupported`);
		},
	};

	for (const tagName in engine.tags) {
		if (!builtInTagWhiteList.includes(tagName)) {
			engine.registerTag(tagName, disabledTag);
		}
	}
})();

function renderBody({ template, req }) {
	const pathSegments = req.params[0].split("/");
	pathSegments.shift(); // remove the leading slash

	return engine.parseAndRenderSync(template, {
		faker: new FakerDrop(),
		req: {
			headers: new HeadersDrop(req.headers),
			queryParams: req.query,
			pathSegments,
			body: new BodyDrop(req),
		},
	});
}

const MAX_BODY_CHAR_LENGTH = 1000000; // 1 M
const reqSymbol = Symbol("req");
const multipartContetTypes = [
	"multipart/mixed",
	"multipart/related",
	"multipart/form-data",
	"multipart/alternate",
];
class BodyDrop extends Drop {
	constructor(req) {
		super();
		// use a symbol to avoid name collisions with the headers
		this[reqSymbol] = req;
	}
	valueOf() {
		// return the whole body as a string
		// truncated to MAX_BODY_CHAR_LENGTH
		return this[reqSymbol]?.body?.substring(0, MAX_BODY_CHAR_LENGTH) || "";
	}
	liquidMethodMissing(key) {
		const req = this[reqSymbol];
		if (req.contentType === "application/json" && req.jsonBody) {
			return req.jsonBody[key];
		}
		if (
			req.contentType === "application/x-www-form-urlencoded" &&
			req.formBody
		) {
			return req.formBody[key];
		}
		if (multipartContetTypes.includes(req.contentType) && req.multiPartSimple) {
			// req.multiPartSimple[key] is either a string or an array of strings here
			return req.multiPartSimple[key];
		}
		// do not support parsing body for other content types
		return undefined;
	}
}

const dropHeaders = new Set(
	(process.env.MOCKBIN_CLOUD_RESTRICTED_HEADERS || "")
		.split(",")
		.map((h) => h.trim().toLowerCase())
		.filter(Boolean),
);

const headersSymbol = Symbol("headers");
class HeadersDrop extends Drop {
	constructor(headers) {
		super();

		// INS-2135
		const filteredHeaders = {};
		for (const [key, value] of Object.entries(headers)) {
			const lowerKey = key.toLowerCase();
			if (dropHeaders.has(lowerKey)) {
				// Mask the value to prevent leaking it.
				filteredHeaders[key] = undefined;
			} else {
				filteredHeaders[key] = value;
			}
		}

		// use a symbol to avoid name collisions with the headers
		this[headersSymbol] = filteredHeaders;
	}
	liquidMethodMissing(key) {
		// normalize key to lowercase since keys in req.headers are lower-cased.
		// https://nodejs.org/api/http.html#http_message_headers
		const lowercasedKey = key.toLowerCase();
		if (
			Object.prototype.hasOwnProperty.call(
				this[headersSymbol],
				lowercasedKey,
			) &&
			typeof this[headersSymbol][lowercasedKey] === "string"
		) {
			return this[headersSymbol][lowercasedKey];
		}
		return undefined;
	}
}

class FakerDrop extends Drop {
	liquidMethodMissing(key) {
		if (
			Object.prototype.hasOwnProperty.call(fakerFunctions, key) &&
			typeof fakerFunctions[key] === "function"
		) {
			return fakerFunctions[key]();
		}
		return undefined;
	}
}

const fakerFunctions = {
	guid: () => faker.string.uuid(),
	timestamp: () => faker.date.anytime().getTime().toString(),
	isoTimestamp: () => faker.date.anytime().toISOString(),
	randomUUID: () => faker.string.uuid(),
	randomAlphaNumeric: () => faker.string.alphanumeric(),
	randomBoolean: () => faker.datatype.boolean(),
	randomInt: () => faker.number.int(),
	randomColor: () => faker.color.human(),
	randomHexColor: () => faker.color.rgb(),
	randomAbbreviation: () => faker.hacker.abbreviation(),
	randomIP: () => faker.internet.ip(),
	randomIPV6: () => faker.internet.ipv6(),
	randomMACAddress: () => faker.internet.mac(),
	randomPassword: () => faker.internet.password(),
	randomLocale: () => faker.location.countryCode(),
	randomUserAgent: () => faker.internet.userAgent(),
	randomProtocol: () => faker.internet.protocol(),
	randomSemver: () => faker.system.semver(),
	randomFirstName: () => faker.person.firstName(),
	randomLastName: () => faker.person.lastName(),
	randomFullName: () => faker.person.fullName(),
	randomNamePrefix: () => faker.person.prefix(),
	randomNameSuffix: () => faker.person.suffix(),
	randomJobArea: () => faker.person.jobArea(),
	randomJobDescriptor: () => faker.person.jobDescriptor(),
	randomJobTitle: () => faker.person.jobTitle(),
	randomJobType: () => faker.person.jobType(),
	randomPhoneNumber: () => faker.phone.number(),
	randomPhoneNumberExt: () => faker.phone.number(),
	randomCity: () => faker.location.city(),
	randomStreetName: () => faker.location.street(),
	randomStreetAddress: () => faker.location.streetAddress(),
	randomCountry: () => faker.location.country(),
	randomCountryCode: () => faker.location.countryCode(),
	randomLatitude: () => faker.location.latitude(),
	randomLongitude: () => faker.location.longitude(),
	randomAvatarImage: () => faker.image.avatar(),
	randomImageUrl: () => faker.image.url(),
	randomAbstractImage: () =>
		faker.image.urlLoremFlickr({ category: "abstract" }),
	randomAnimalsImage: () => faker.image.urlLoremFlickr({ category: "animals" }),
	randomBusinessImage: () =>
		faker.image.urlLoremFlickr({ category: "business" }),
	randomCatsImage: () => faker.image.urlLoremFlickr({ category: "cats" }),
	randomCityImage: () => faker.image.urlLoremFlickr({ category: "city" }),
	randomFoodImage: () => faker.image.urlLoremFlickr({ category: "food" }),
	randomNightlifeImage: () =>
		faker.image.urlLoremFlickr({ category: "nightlife" }),
	randomFashionImage: () => faker.image.urlLoremFlickr({ category: "fashion" }),
	randomPeopleImage: () => faker.image.urlLoremFlickr({ category: "people" }),
	randomNatureImage: () => faker.image.urlLoremFlickr({ category: "nature" }),
	randomSportsImage: () => faker.image.urlLoremFlickr({ category: "sports" }),
	randomTransportImage: () =>
		faker.image.urlLoremFlickr({ category: "transport" }),
	randomImageDataUri: () => faker.image.dataUri(),
	randomBankAccount: () => faker.finance.accountNumber(),
	randomBankAccountName: () => faker.finance.accountName(),
	// faker.finance.maskedNumber() removed in v10; replacement per faker's own
	// deprecation notice: https://github.com/faker-js/faker/blob/v9.8.0/src/modules/finance/index.ts#L220
	randomCreditCardMask: () =>
		faker.finance.iban().replace(/(?<=.{4})\w(?=.{2})/g, "*"),
	randomBankAccountBic: () => faker.finance.bic(),
	randomBankAccountIban: () => faker.finance.iban(),
	randomTransactionType: () => faker.finance.transactionType(),
	randomCurrencyCode: () => faker.finance.currencyCode(),
	randomCurrencyName: () => faker.finance.currencyName(),
	randomCurrencySymbol: () => faker.finance.currencySymbol(),
	randomBitcoin: () => faker.finance.bitcoinAddress(),
	randomCompanyName: () => faker.company.name(),
	randomCompanySuffix: () => faker.company.name(),
	randomBs: () => faker.company.buzzPhrase(),
	randomBsAdjective: () => faker.company.buzzAdjective(),
	randomBsBuzz: () => faker.company.buzzVerb(),
	randomBsNoun: () => faker.company.buzzNoun(),
	randomCatchPhrase: () => faker.company.catchPhrase(),
	randomCatchPhraseAdjective: () => faker.company.catchPhraseAdjective(),
	randomCatchPhraseDescriptor: () => faker.company.catchPhraseDescriptor(),
	randomCatchPhraseNoun: () => faker.company.catchPhraseNoun(),
	randomDatabaseColumn: () => faker.database.column(),
	randomDatabaseType: () => faker.database.type(),
	randomDatabaseCollation: () => faker.database.collation(),
	randomDatabaseEngine: () => faker.database.engine(),
	randomDateFuture: () => faker.date.future().toISOString(),
	randomDatePast: () => faker.date.past().toISOString(),
	randomDateRecent: () => faker.date.recent().toISOString(),
	randomWeekday: () => faker.date.weekday(),
	randomMonth: () => faker.date.month(),
	randomDomainName: () => faker.internet.domainName(),
	randomDomainSuffix: () => faker.internet.domainSuffix(),
	randomDomainWord: () => faker.internet.domainWord(),
	randomEmail: () => faker.internet.email(),
	randomExampleEmail: () => faker.internet.exampleEmail(),
	randomUserName: () => faker.internet.username(),
	randomUrl: () => faker.internet.url(),
	randomFileName: () => faker.system.fileName(),
	randomFileType: () => faker.system.fileType(),
	randomFileExt: () => faker.system.fileExt(),
	randomCommonFileName: () => faker.system.commonFileName(),
	randomCommonFileType: () => faker.system.commonFileType(),
	randomCommonFileExt: () => faker.system.commonFileExt(),
	randomFilePath: () => faker.system.filePath(),
	randomDirectoryPath: () => faker.system.directoryPath(),
	randomMimeType: () => faker.system.mimeType(),
	randomPrice: () => faker.commerce.price(),
	randomProduct: () => faker.commerce.product(),
	randomProductAdjective: () => faker.commerce.productAdjective(),
	randomProductMaterial: () => faker.commerce.productMaterial(),
	randomProductName: () => faker.commerce.productName(),
	randomDepartment: () => faker.commerce.department(),
	randomNoun: () => faker.hacker.noun(),
	randomVerb: () => faker.hacker.verb(),
	randomIngverb: () => faker.hacker.ingverb(),
	randomAdjective: () => faker.hacker.adjective(),
	randomWord: () => faker.hacker.noun(),
	randomWords: () => faker.lorem.words(),
	randomPhrase: () => faker.hacker.phrase(),
	randomLoremWord: () => faker.lorem.word(),
	randomLoremWords: () => faker.lorem.words(),
	randomLoremSentence: () => faker.lorem.sentence(),
	randomLoremSentences: () => faker.lorem.sentences(),
	randomLoremParagraph: () => faker.lorem.paragraph(),
	randomLoremParagraphs: () => faker.lorem.paragraphs(),
	randomLoremText: () => faker.lorem.text(),
	randomLoremSlug: () => faker.lorem.slug(),
	randomLoremLines: () => faker.lorem.lines(),
};

function removeSensitiveData(entry) {
	const url = entry.request.url;
	const idx = url.indexOf("?");
	const newUrl = idx !== -1 ? url.substring(0, idx) : url;

	return {
		startedDateTime: entry.startedDateTime,
		clientIPAddress: entry.clientIPAddress,
		request: {
			method: entry.request.method,
			url: newUrl,
			httpVersion: entry.request.httpVersion,
			headersSize: entry.request.headersSize,
			bodySize: entry.request.bodySize,
		},
	};
}
