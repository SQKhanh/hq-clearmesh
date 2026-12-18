/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Zero circular dependencies allowed across ClearMesh layers",
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: "domain-is-pure",
      severity: "error",
      comment: "domain/ must never import adapters, services, features, react, viem, or zama sdk",
      from: {
        path: "^src/domain/",
      },
      to: {
        path: "^src/(adapters|services|features)/|node_modules/(react|viem|@zama-fhe)",
      },
    },
    {
      name: "adapters-no-upward-deps",
      severity: "error",
      comment: "adapters/ must not import services/ or features/",
      from: {
        path: "^src/adapters/",
      },
      to: {
        path: "^src/(services|features)/",
      },
    },
    {
      name: "services-no-ui-deps",
      severity: "error",
      comment: "services/ must not import features/ or react",
      from: {
        path: "^src/services/",
      },
      to: {
        path: "^src/features/|node_modules/react",
      },
    },
    {
      name: "no-deprecated-relayer-sdk",
      severity: "error",
      comment: "Deprecated @zama-fhe/relayer-sdk is strictly forbidden",
      from: {},
      to: {
        path: "@zama-fhe/relayer-sdk",
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: "tsconfig.app.json",
    },
  },
};
