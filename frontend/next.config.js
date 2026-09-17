/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  experimental: {
    serverComponentsExternalPackages: ['pg']
  },

  async rewrites() {
  return [
    {
      source: '/backend/:path*',
      destination: 'http://localhost:3000/:path*'
    }
  ];
}
};

module.exports = nextConfig;