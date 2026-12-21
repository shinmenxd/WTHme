import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ root: 'preview', base: './', plugins: [react()], build: { outDir: '/home/hatch/workspace/your_files/wthme-astryx-preview-v2/app', emptyOutDir: true } });
