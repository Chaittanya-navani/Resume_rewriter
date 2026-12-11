/** @type {import('next').NextConfig} */
const backendPort = process.env.BACKEND_PORT?.trim() || "5000";
const backendProxyOrigin = `http://localhost:${backendPort}`;

const nextConfig = {
  outputFileTracingIncludes: {
    "/api/*": ["./assets/default-template/Resume_Template.docx"],
  },
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];

    return [
      {
        source: "/api/:path*",
        destination: `${backendProxyOrigin}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
