/**
 * pm2 configuration for the VPS.
 *
 * PORT is set here rather than in .env because `next start` reads the port
 * from the process environment, not from the dotenv files it loads for the
 * app - so a PORT in .env is silently ignored and the server binds 3000,
 * which on this box is already taken.
 *
 * PATH pins node 20 from nvm: the system node is 18 and Next 16 requires
 * >=20.9, and pm2's daemon does not necessarily carry the right one.
 */
const NODE_BIN = '/root/.nvm/versions/node/v20.20.2/bin';

module.exports = {
  apps: [
    {
      name: 'sosmed-studio',
      cwd: '/var/www/sosmed-studio',
      script: 'bash',
      args: '-c "npm run start"',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      // A crash loop should stop looping: without this a misconfiguration
      // restarts forever and buries the first, most useful error.
      max_restarts: 10,
      min_uptime: '20s',
      env: {
        NODE_ENV: 'production',
        PORT: '4180',
        PATH: `${NODE_BIN}:${process.env.PATH}`,
      },
    },
  ],
};
