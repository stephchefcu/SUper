/** @type {import('next').NextConfig} */
const nextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  // Shareable vanity URL (profileUrl = super.satashkent.uz/@username). A folder named @... would be a
  // parallel-route slot, so the route lives at /u/[username].
  async rewrites() {
    return [{ source: '/@:username', destination: '/u/:username' }];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'firebasestorage.googleapis.com',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      }
    ],
  }
};

export default nextConfig;
