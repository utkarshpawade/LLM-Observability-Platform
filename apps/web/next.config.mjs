/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Transpile workspace packages once they're consumed from apps/web.
  transpilePackages: ["@lensight/sdk", "@lensight/db", "@lensight/shared"],
  typedRoutes: true,
  // Workspace packages export TS source with `.js` extensions in imports
  // (so they stay Node-ESM-compatible). webpack doesn't strip those by
  // default; this teaches it to try `.ts`/`.tsx` first.
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js", ".jsx"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
