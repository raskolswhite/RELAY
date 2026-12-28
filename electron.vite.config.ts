import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      // A sandboxed preload cannot be an ES module, so emit CommonJS (`out/preload/index.cjs`).
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: [
        { find: '@renderer', replacement: resolve(__dirname, 'src/renderer') },
        { find: '@shared', replacement: resolve(__dirname, 'src/shared') },
        { find: '@components', replacement: resolve(__dirname, 'src/renderer/components') },
        { find: '@ui', replacement: resolve(__dirname, 'src/renderer/components/ui') },
        { find: '@lib', replacement: resolve(__dirname, 'src/renderer/lib') },
        { find: '@hooks', replacement: resolve(__dirname, 'src/renderer/hooks') },
        { find: /^@utils$/, replacement: resolve(__dirname, 'src/renderer/lib/utils.ts') },
        { find: '@utils', replacement: resolve(__dirname, 'src/renderer/lib') },
        { find: '@', replacement: resolve(__dirname, 'src/renderer') }
      ]
    },
    plugins: [react()]
  }
})