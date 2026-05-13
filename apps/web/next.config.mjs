/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Transpile workspace packages once they're consumed from apps/web.
  transpilePackages: ["@lensight/sdk", "@lensight/db", "@lensight/shared"],
  typedRoutes: true,
};

export default nextConfig;
