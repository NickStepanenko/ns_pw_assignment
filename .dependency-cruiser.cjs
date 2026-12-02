module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-unresolved",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "client-components-do-not-import-server-integrations",
      severity: "error",
      from: {
        path: "^src/(features/visibility/(dashboard|components/)|app/providers)",
      },
      to: {
        path: "^src/(lib/prisma|features/visibility/(providers|analysis|snapshots|repository|service|worker))",
      },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules|src/generated" },
    exclude: "^src/generated",
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
    },
  },
};
