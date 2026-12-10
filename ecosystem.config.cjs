module.exports = {
  apps: [
    {
      name: 'avoidance-studio-dev',
      script: './node_modules/vite/bin/vite.js',
      cwd: __dirname,
    },
    {
      name: 'avoidance-studio-prod',
      script: './node_modules/vite/bin/vite.js',
      args: 'preview',
      cwd: __dirname,
    },
  ],
};
