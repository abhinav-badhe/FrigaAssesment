import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const { PORT = '4000' } = loadEnv(mode, '../server', 'PORT');
  const target = 'http://127.0.0.1:' + PORT;
  return {
    plugins: [react(), tailwind()],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react',
                test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
              },
              {
                name: 'controls',
                test: /node_modules[\\/](@radix-ui|radix-ui|@floating-ui|lucide-react)[\\/]/,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': target,
        '/docs': target,
        '/openapi.json': target,
        '/healthz': target,
        '/readyz': target,
        '/socket.io': { target, ws: true },
      },
    },
  };
});
