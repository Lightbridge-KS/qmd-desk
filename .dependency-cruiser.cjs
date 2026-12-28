const imports = {
	protocol: "protocol",
	core: "core|protocol",
	editor: "editor|core|protocol",
	server: "server|protocol",
};
const error = (name, to) => ({ name, severity: "error", from: {}, to });
module.exports = {
	options: {
		tsPreCompilationDeps: true,
		enhancedResolveOptions: {
			exportsFields: ["exports"],
			conditionNames: ["import", "node", "default"],
		},
		doNotFollow: { path: "node_modules" },
	},
	forbidden: [
		error("unresolved", { couldNotResolve: true }),
		error("cycle", { circular: true }),
	],
	allowedSeverity: "error",
	allowed: [
		...Object.entries(imports).map(([from, to]) => ({
			from: { path: `^src/${from}/` },
			to: { path: `^src/(${to})/` },
		})),
		{ from: { path: "^src/server/" }, to: { dependencyTypes: ["core"] } },
		{
			from: { path: "^src/(server|editor|protocol)/" },
			to: { dependencyTypes: ["npm"] },
		},
	],
};
