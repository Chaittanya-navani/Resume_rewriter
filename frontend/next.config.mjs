/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    "/api/*": ["./assets/default-template/Resume_Template.docx"],
  },
};

export default nextConfig;
