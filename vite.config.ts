import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function sonarBuildMetaPlugin(appName: string): Plugin {
  const proc = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process;
  const env = proc?.env ?? {};

  const rawSha = (
    env.VERCEL_GIT_COMMIT_SHA ||
    env.GITHUB_SHA ||
    env.VITE_GIT_COMMIT_SHA ||
    ''
  ).trim();

  const commitSha = /^[a-f0-9]{7,40}$/i.test(rawSha)
    ? rawSha.toLowerCase()
    : 'local-dev';
  const commitShort =
    commitSha === 'local-dev' ? 'local-dev' : commitSha.slice(0, 7);
  const branch = (
    env.VERCEL_GIT_COMMIT_REF ||
    env.GITHUB_REF_NAME ||
    'main'
  ).trim();
  const target = env.SONAR_BUILD_TARGET
    ? env.SONAR_BUILD_TARGET.trim()
    : env.VERCEL
      ? `vercel_${env.VERCEL_ENV || 'production'}`
      : env.GITHUB_ACTIONS
        ? 'hetzner_standby'
        : 'local';
  const builtAt = new Date().toISOString();

  const payloadJson = JSON.stringify(
    {
      app: appName,
      commit_sha: commitSha,
      commit_short: commitShort,
      branch,
      target,
      built_at: builtAt,
    },
    null,
    2
  );

  return {
    name: 'sonar-build-meta',
    config() {
      return {
        define: {
          'import.meta.env.VITE_SONAR_COMMIT_SHORT': JSON.stringify(commitShort),
          'import.meta.env.VITE_SONAR_BUILD_TARGET': JSON.stringify(target),
          'import.meta.env.VITE_SONAR_BUILT_AT': JSON.stringify(builtAt),
        },
      };
    },
    transformIndexHtml(html: string) {
      if (commitShort === 'local-dev' || html.includes('name="sonar-commit"')) {
        return html;
      }
      return html.replace(
        '</head>',
        `  <meta name="sonar-commit" content="${commitShort}" />\n  </head>`
      );
    },
    configureServer(server) {
      server.middlewares.use('/build-meta.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(payloadJson);
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'build-meta.json',
        source: payloadJson,
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), sonarBuildMetaPlugin('sonar-cockpit')],
});