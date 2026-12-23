const debug = require("debug")("mockbin");
const express = require("express");
const mw = require("./middleware");
const routes = require("./routes");

module.exports = function (options) {
	const router = express.Router();
	const bodyParser = mw.bodyParser(options);

	const endpoints = [
		{ action: "all", path: "/request*", route: routes.request },
	];

	// Only expose necessary routes if running in cloud mock
	if (process.env.MOCKBIN_IS_CLOUD_MOCK !== "true") {
		endpoints.unshift(
			{ action: "get", path: "/", route: routes.hello },
			{ action: "all", path: "/ip", route: routes.ips.one },
			{ action: "all", path: "/agent", route: routes.headers.agent },
			{ action: "all", path: "/status/:code/:reason?", route: routes.status },
			{ action: "all", path: "/headers", route: routes.headers.all },
			{ action: "all", path: "/header/:name", route: routes.headers.one },
			{
				action: "all",
				path: "/header/:name/:value",
				route: routes.headers.set,
			},
			{ action: "all", path: "/cookies", route: routes.cookies.all },
			{ action: "all", path: "/cookie/:name", route: routes.cookies.one },
			{
				action: "all",
				path: "/cookie/:name/:value",
				route: routes.cookies.set,
			},
			{
				action: "all",
				path: "/redirect/:status_code/:count?",
				route: routes.redirect,
			},
			{ action: "all", path: "/delay/:ms?", route: routes.delay },
			{ action: "all", path: "/stream/:chunks?", route: routes.stream },
			{ action: "all", path: "/har*", route: routes.har },
			{ action: "all", path: "/echo*", route: routes.echo },
		);
	}

	endpoints.forEach((endpoint) => {
		// assign router to action at path
		router[endpoint.action].apply(
			router,
			[endpoint.path].concat([
				bodyParser,
				endpoint.route,
				mw.cors,
				mw.poweredBy,
				mw.negotiateContent,
			]),
		);
	});

	if (options?.redis) {
		router.use("/bin", routes.bins(options.redis, bodyParser, options));
	} else {
		debug("no redis dsn provided, will not load bin routes");
	}

	if (process.env.MOCKBIN_IS_CLOUD_MOCK !== "true") {
		// duplicate routes with gzip forced
		router.use("/gzip", routes.gzip, mw.compression, Object.assign(router));
	}

	return router;
};
